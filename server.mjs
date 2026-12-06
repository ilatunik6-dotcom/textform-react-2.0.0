import express from "express";
import multer from "multer";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const limit = 2 * 1024 * 1024;
const wordType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const dbPath = resolve(process.env.TEXTFORM_DB_PATH || "templates.db");
mkdirSync(dirname(dbPath), {recursive: true});
const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;
  BEGIN IMMEDIATE;
  CREATE TABLE IF NOT EXISTS templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, original_text TEXT NOT NULL,
    variables_json TEXT NOT NULL, created_at TEXT NOT NULL, source_docx BLOB
  );
  CREATE TABLE IF NOT EXISTS exports (
    id INTEGER PRIMARY KEY, template_id INTEGER NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
    format TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS exports_template ON exports(template_id);
`);
if (!db.prepare("PRAGMA table_info(templates)").all().some(column => column.name === "source_docx")) {
  db.exec("ALTER TABLE templates ADD COLUMN source_docx BLOB");
}
db.exec("COMMIT");

const app = express();
app.disable("x-powered-by");
app.use(express.json({limit: "18mb"}));
const upload = multer({limits: {fileSize: limit + 1, files: 1, fields: 0}}).single("file");
const find = db.prepare("SELECT * FROM templates WHERE id = ?");
const timestamp = () => new Date().toISOString();
function fail(status, message) {
  throw Object.assign(new Error(message), {status});
}

function word(docx, replacements) {
  return new Promise((done, reject) => {
    const executable = process.env.TEXTFORM_PYTHON || (process.platform === "win32" ? "python" : "python3");
    const worker = spawn(executable, [resolve(root, "word_worker.py")], {windowsHide: true});
    const chunks = [];
    let bytes = 0;
    const timeout = setTimeout(() => {
      worker.kill();
      reject(Object.assign(new Error("Обработка DOCX заняла слишком много времени."), {status: 503}));
    }, 15000);
    worker.stdout.on("data", chunk => {
      bytes += chunk.length;
      if (bytes > 32 * limit) {
        worker.kill();
        reject(Object.assign(new Error("Превышен допустимый размер данных."), {status: 413}));
      } else chunks.push(chunk);
    });
    worker.stderr.resume();
    worker.stdin.on("error", reject);
    worker.on("error", reject);
    worker.on("close", code => {
      clearTimeout(timeout);
      try {
        if (code !== 0) throw new Error("Сбой обработки DOCX.");
        const output = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (output.error) fail(400, output.error);
        done(output);
      } catch (error) { reject(error); }
    });
    worker.stdin.end(JSON.stringify({docx, replacements}));
  });
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function variablesFor(text, variables, document) {
  if (!Array.isArray(variables) || !variables.length) fail(400, "Добавьте хотя бы одну переменную.");
  const names = new Map();
  const chars = Array.from(text);
  const fragments = variables.map(item => {
    if (!object(item)) fail(400, "Некорректный формат переменной.");
    const {start, end} = item;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!/^[A-Za-zА-Яа-яЁё0-9 _-]{1,80}$/.test(name)) fail(400, "Некорректное название переменной.");
    const key = name.toLowerCase();
    if (names.has(key) && names.get(key) !== name) fail(400, "Названия переменных совпадают.");
    names.set(key, name);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > chars.length) {
      fail(400, "Некорректные границы выделения.");
    }
    if (document && !document.paragraphs.some(([left, right]) => left <= start && end <= right)) {
      fail(400, "Фрагмент DOCX должен находиться в одном абзаце.");
    }
    return {name, start, end, sample: chars.slice(start, end).join("")};
  }).sort((a, b) => a.start - b.start);
  if (fragments.some((fragment, i) => i > 0 && fragment.start < fragments[i - 1].end)) {
    fail(400, "Выделенные фрагменты пересекаются.");
  }
  return fragments;
}

app.post("/api/upload", upload, async (req, res) => {
  if (!req.file) fail(400, "Выберите файл TXT или DOCX.");
  const {buffer, originalname} = req.file;
  if (buffer.length > limit) fail(413, "Файл слишком большой. Максимальный размер — 2 МБ.");
  const extension = extname(originalname).toLowerCase();
  if (extension === ".docx") {
    const docx = buffer.toString("base64");
    const document = await word(docx);
    if (Buffer.byteLength(document.text) > limit) fail(413, "Текст слишком большой.");
    return res.json({...document, docx});
  }
  if (extension !== ".txt") fail(400, "Поддерживаются только файлы TXT и DOCX.");
  let text;
  try { text = new TextDecoder("utf-8", {fatal:true}).decode(buffer); }
  catch { fail(400, "Не удалось прочитать файл. Сохраните его в кодировке UTF-8."); }
  res.json({text: text.replace(/\r\n?/g, "\n")});
});

app.post("/api/templates", async (req, res) => {
  if (!object(req.body)) fail(400, "Ожидается объект JSON.");
  const {text, docx} = req.body;
  const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
  if (!name || Array.from(name).length > 100) fail(400, "Укажите название шаблона (до 100 символов).");
  if (typeof text !== "string" || !text.trim()) fail(400, "Текст шаблона пуст.");
  if (Buffer.byteLength(text) > limit) fail(413, "Текст слишком большой.");
  let raw = null;
  let document = null;
  if (docx != null) {
    if (typeof docx !== "string") fail(400, "Некорректный DOCX.");
    raw = Buffer.from(docx, "base64");
    if (raw.length > limit) fail(413, "Файл слишком большой.");
    if (raw.toString("base64") !== docx) fail(400, "Некорректный DOCX.");
    document = await word(docx);
    if (document.text !== text) fail(400, "Текст не совпадает с исходным DOCX.");
  }
  const fragments = variablesFor(text, req.body.variables, document);
  db.exec("BEGIN IMMEDIATE");
  let id;
  try {
    if (db.prepare("SELECT name FROM templates").all().some(row => row.name.trim() === name)) {
      fail(409, "Шаблон с таким названием уже существует. Введите другое название.");
    }
    id = db.prepare(`INSERT INTO templates(name, original_text, variables_json, created_at, source_docx)
      VALUES (?, ?, ?, ?, ?)`).run(name, text, JSON.stringify(fragments), timestamp(), raw).lastInsertRowid;
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  res.status(201).json({id});
});

app.get("/api/templates", (_req, res) => {
  const rows = db.prepare(`SELECT t.id, t.name, t.variables_json, t.created_at,
      COUNT(e.id) AS export_count, MAX(e.created_at) AS last_export_at
      FROM templates t LEFT JOIN exports e ON e.template_id = t.id GROUP BY t.id ORDER BY t.id DESC`).all();
  res.json(rows.map(({variables_json, ...row}) => {
    const variables = [...new Set(JSON.parse(variables_json).map(v => v.name))];
    return {...row, variables, variable_count: variables.length};
  }));
});

app.get("/api/templates/:id", async (req, res) => {
  const row = find.get(req.params.id);
  if (!row) fail(404, "Шаблон не найден.");
  const source = row.source_docx;
  const info = source ? await word(Buffer.from(source).toString("base64")) : {page_breaks: []};
  res.json({id: row.id, name: row.name, text: row.original_text, variables: JSON.parse(row.variables_json),
    page_breaks: info.page_breaks, format: source ? "docx" : "txt"});
});

app.delete("/api/templates/:id", (req, res) => {
  if (!db.prepare("DELETE FROM templates WHERE id = ?").run(req.params.id).changes) fail(404, "Шаблон не найден.");
  res.json({message: "Шаблон удалён."});
});

app.post("/api/templates/:id/generate", async (req, res) => {
  const row = find.get(req.params.id);
  if (!row) fail(404, "Шаблон не найден.");
  const values = req.body?.values;
  if (!object(values)) fail(400, "Некорректные значения полей.");
  const variables = JSON.parse(row.variables_json).sort((a, b) => a.start - b.start);
  const missing = [...new Set(variables.map(v => v.name))].filter(name =>
    !Object.hasOwn(values, name) || typeof values[name] !== "string" || !values[name].trim());
  if (missing.length) fail(400, "Заполните обязательные поля: " + missing.join(", "));
  const ranges = variables.map(({start, end, name}) => [start, end, values[name]]);
  if (ranges.reduce((size, range) => size + Buffer.byteLength(range[2]), 0) > 4 * limit) {
    fail(413, "Превышен допустимый размер данных.");
  }
  const format = req.body.format ?? (row.source_docx ? "docx" : "txt");
  let output;
  if (format === "docx" && row.source_docx) {
    const document = await word(Buffer.from(row.source_docx).toString("base64"), ranges.reverse());
    output = Buffer.from(document.docx, "base64");
  } else if (format === "txt") {
    const chars = Array.from(row.original_text);
    let offset = 0;
    const chunks = [];
    for (const [start, end, value] of ranges) {
      chunks.push(chars.slice(offset, start).join(""), value);
      offset = end;
    }
    chunks.push(chars.slice(offset).join(""));
    output = Buffer.from(chunks.join(""));
  } else fail(400, "Этот формат экспорта недоступен.");
  if (!db.prepare(`INSERT INTO exports(template_id, format, created_at)
      SELECT id, ?, ? FROM templates WHERE id = ?`).run(format, timestamp(), row.id).changes) {
    fail(404, "Шаблон не найден.");
  }
  const filename = row.name.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "") || "document";
  res.attachment(`${filename}_generated.${format}`)
    .type(format === "docx" ? wordType : "text/plain; charset=utf-8").send(output);
});

app.use(express.static(resolve(root, "dist")));
app.use((_req, res) => res.status(404).json({error: "Страница не найдена."}));
app.use((error, _req, res, _next) => {
  const status = error instanceof multer.MulterError ? 413 : error.status || 500;
  if (status >= 500) console.error(error.message);
  res.status(status).json({error: status === 413 ? "Превышен допустимый размер данных."
    : status === 500 ? "Не удалось обработать запрос." : error.message});
});
const port = Number(process.env.PORT || 5000);
const server = app.listen(port, process.env.HOST || "127.0.0.1", () => console.log(`ТекстФорм готов на порту ${server.address().port}`));

