import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";

test("загрузка, разметка, экспорт и история TXT и DOCX", async () => {
  const temp = await mkdtemp(join(tmpdir(), "textform-"));
  const legacy = new DatabaseSync(join(temp, "test.db"));
  legacy.exec(`CREATE TABLE templates(id INTEGER PRIMARY KEY, name TEXT NOT NULL,
    original_text TEXT NOT NULL, variables_json TEXT NOT NULL, created_at TEXT NOT NULL)`);
  legacy.prepare("INSERT INTO templates VALUES (?, ?, ?, ?, ?)").run(1, "Старый", "Имя",
    JSON.stringify([{name: "Имя", start: 0, end: 3}]), "2026-12-01T10:00:00");
  legacy.close();
  const child = spawn(process.execPath, ["server.mjs"], {
    env: {...process.env, HOST: "127.0.0.1", PORT: "0", TEXTFORM_DB_PATH: join(temp, "test.db")},
    stdio: ["ignore", "pipe", "inherit"]
  });
  const closed = once(child, "close");
  try {
    const [stdout] = await Promise.race([
      once(child.stdout, "data"),
      closed.then(() => { throw new Error("Сервер завершился до запуска."); })
    ]);
    const port = String(stdout).match(/порту (\d+)/)?.[1];
    assert.ok(port);
    const api = (path, options) => fetch(`http://127.0.0.1:${port}/api/${path}`, options);
    const post = (path, body) => api(path, {method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify(body)});
    const upload = (data, name) => {
      const body = new FormData();
      body.append("file", new Blob([data]), name);
      return api("upload", {method: "POST", body});
    };
    const old = await (await api("templates/1")).json();
    assert.equal(old.name, "Старый");
    const previous = await post("templates/1/generate", {values: {Имя: "Иван"}});
    assert.equal(await previous.text(), "Иван");
    const source = await (await upload("😀 Имя и Имя\r\n", "demo.txt")).json();
    const variable = (name, start, end) => ({name, start, end});
    const body = {name: "Договор", text: source.text, variables: [
      variable("Клиент", 2, 5), variable("Клиент", 8, 11)
    ]};
    assert.equal((await post("templates", {...body, variables: [...body.variables, variable("Ошибка", 3, 5)]})).status, 400);
    const responses = await Promise.all([post("templates", body), post("templates", {...body, name:" Договор "})]);
    assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
    const {id} = await responses.find(r => r.status === 201).json();
    assert.equal((await post(`templates/${id}/generate`, {values: {Клиент: " "}})).status, 400);
    const txt = await post(`templates/${id}/generate`, {values: {Клиент: "Иван"}});
    assert.equal(await txt.text(), "😀 Иван и Иван\n");
    assert.equal((await (await api("templates")).json())[0].export_count, 1);
    assert.equal((await upload(Buffer.alloc(2 * 1024 * 1024 + 1), "large.txt")).status, 413);
    assert.equal((await upload("not zip", "bad.docx")).status, 400);
    const loaded = await upload(await readFile("demo.docx"), "demo.docx");
    assert.equal(loaded.status, 200);
    const doc = await loaded.json();
    const sample = "ИМЯ ЗАКАЗЧИКА";
    const variables = [...doc.text.matchAll(/ИМЯ ЗАКАЗЧИКА/g)].map(match =>
      variable("Клиент", match.index, match.index + sample.length));
    const saved = await post("templates", {name: "ДОГОВОР", text: doc.text, docx: doc.docx, variables});
    assert.equal(saved.status, 201);
    const wordId = (await saved.json()).id;
    const generated = await post(`templates/${wordId}/generate`, {values: {Клиент: "Иван"}});
    assert.equal(generated.status, 200);
    assert.match(generated.headers.get("content-disposition"), /\.docx/);
    const reopened = await upload(await generated.arrayBuffer(), "result.docx");
    assert.equal(reopened.status, 200);
    assert.equal((await reopened.json()).text, doc.text.replaceAll(sample, "Иван"));
    assert.equal((await (await api("templates")).json())[0].export_count, 1);
  } finally {
    child.kill();
    await closed;
    await rm(temp, {recursive: true, force: true});
  }
});

