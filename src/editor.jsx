import React from "react";
import { createRoot } from "react-dom/client";

const $ = (id) => document.getElementById(id);
let sourceText = "";
let variables = [];
let selection = null;
let pending = [];
let docx = null;
let paragraphs = [];
let pageBreaks = [];
let activeTemplateId = null;
let toastTimer;

function toast(message, error=false) {
  const el=$("toast"); el.textContent=message; el.className="toast show"+(error?" error":"");
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.className="toast",3000);
}
async function api(url, options={}) {
  const response=await fetch(url,options);
  const type=response.headers.get("content-type")||"";
  if(!response.ok) {
    let message="Произошла ошибка.";
    if(type.includes("application/json")) { const d=await response.json(); message=d.error||message; }
    else message=await response.text();
    throw new Error(message);
  }
  return response;
}
function showView(view) {
  $("createView").classList.toggle("hidden",view!=="create");
  $("libraryView").classList.toggle("hidden",view!=="library");
  $("pageTitle").textContent=view==="create"?"Создать шаблон":"Мои шаблоны";
  document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.view===view));
  if(view==="library") loadTemplates();
}
document.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",()=>showView(b.dataset.view)));
$("newTemplate").onclick=$("emptyCreate").onclick=()=>showView("create");

async function loadFile(file) {
  if(!file) return;
  $("fileInput").value = "";
  $("fileStatus").textContent = "Загрузка файла…";
  const form=new FormData(); form.append("file",file);
  try {
    const response=await api("/api/upload",{method:"POST",body:form});
    const data=await response.json();
    sourceText=data.text; variables=[]; pending=[];
    docx=data.docx || null;
    paragraphs=data.paragraphs || [];
    pageBreaks=data.page_breaks || [];
    $("fileBadge").textContent=docx?"DOCX":"TXT";
    $("editText").classList.add("hidden");
    $("sourceText").classList.remove("hidden");
    $("toggleEdit").textContent="Редактировать текст";
    $("selectionCard").classList.add("hidden");
    hideConfirmation();
    $("documentName").textContent=data.filename||file.name;
    $("fileStatus").textContent="Файл загружен";
    $("uploadZone").classList.add("hidden");
    $("documentArea").classList.remove("hidden");
    $("charCount").textContent=Array.from(sourceText).length.toLocaleString("ru-RU")+" символов";
    renderVariables(); updateSaveButton();
    $("sourceText").scrollTop = 0;
    toast("Файл успешно загружен.");
  } catch(e) {
    $("fileStatus").textContent = sourceText ? "Файл загружен" : "Файл не загружен";
    toast(e.message,true);
  }
}
$("fileInput").addEventListener("change",e=>loadFile(e.target.files[0]));
$("replaceFile").onclick=()=> $("fileInput").click();
const zone=$("uploadZone");
zone.addEventListener("dragover",e=>{e.preventDefault();zone.classList.add("drag")});
zone.addEventListener("dragleave",()=>zone.classList.remove("drag"));
zone.addEventListener("drop",e=>{e.preventDefault();zone.classList.remove("drag");loadFile(e.dataTransfer.files[0])});
function overlaps(a,b) { return a.start < b.end && b.start < a.end; }

function renderDocument(container, text, fragments, renderFragment, breaks, filling = false) {
  const chars = Array.from(text);
  const fields = [...fragments].sort((a,b)=>a.start-b.start).map(fragment => ({
    ...fragment,
    node: renderFragment(fragment, chars.slice(fragment.start, fragment.end).join(""))
  }));
  function renderRange(start, end, measuring) {
    const content = document.createDocumentFragment();
    let offset = start;
    for (const field of fields) {
      if (field.end <= start) continue;
      if (field.start >= end) break;
      const left = Math.max(start, field.start), right = Math.min(end, field.end);
      if (offset < left) content.append(chars.slice(offset, left).join(""));
      const node = measuring || left !== field.start || right !== field.end
        ? field.node.cloneNode(true) : field.node;
      if (!filling) node.textContent = chars.slice(left, right).join("");
      content.append(node);
      offset = right;
    }
    if (offset < end) content.append(chars.slice(offset, end).join(""));
    return content;
  }
  function sheet() {
    const page = document.createElement("section");
    page.className = "document-sheet";
    const body = document.createElement("div");
    body.className = "sheet-content";
    page.append(body);
    return {page, body};
  }

  const scroll = container.scrollTop;
  const output = document.createDocumentFragment();
  const measure = sheet();
  measure.page.classList.add("sheet-measure");
  document.body.append(measure.page);
  const available = measure.body.clientHeight;
  const boundaries = [...new Set(breaks.filter(offset =>
    offset > 0 && offset < chars.length &&
    (!filling || !fields.some(field=>field.start < offset && offset < field.end))
  ))].sort((a,b)=>a-b);
  boundaries.push(chars.length);
  let start = 0;
  try {
    for (const limit of boundaries) {
      do {
        const fits = end => {
          measure.body.replaceChildren(renderRange(start, end, true));
          return measure.body.scrollHeight <= available;
        };
        let low = start, high = Math.min(start + 2048, limit);
        while (fits(high)) {
          low = high;
          if (high === limit) break;
          high = Math.min(start + 2 * (high - start), limit);
        }
        while (high - low > 1) {
          const mid = Math.floor((low + high) / 2);
          if (fits(mid)) low = mid;
          else high = mid;
        }
        let end = low;
        if (end < limit) {
          const nearby = chars.slice(Math.max(start, end - 80), end);
          const whitespace = nearby.findLastIndex(char => /\s/.test(char));
          if (whitespace !== -1) end -= nearby.length - whitespace - 1;
          if (filling) {
            const field = fields.find(field=>field.start < end && end < field.end);
            if (field) end = field.start === start ? field.end : field.start;
          }
          if (end === start) end = filling
            ? (fields.find(field=>field.start === start)?.end ?? start + 1) : start + 1;
        }
        const {page, body} = sheet();
        body.append(renderRange(start, end, false));
        output.append(page);
        start = end;
      } while (start < limit);
    }
    container.replaceChildren(output);
    container.scrollTop = scroll;
  } finally {
    measure.page.remove();
  }
}

function hideConfirmation() {
  selection = null;
  $("confirmSelection").classList.add("hidden");
}

function captureSelection(event) {
  hideConfirmation();
  const area = $("sourceText"), current = window.getSelection();
  if (!current.rangeCount || current.isCollapsed || !$("selectionCard").classList.contains("hidden")) return;
  const range = current.getRangeAt(0);
  if (!area.contains(range.startContainer) || !area.contains(range.endContainer)) return;
  const prefix = document.createRange();
  prefix.selectNodeContents(area);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = Array.from(prefix.toString()).length;
  const end = start + Array.from(range.toString()).length;
  const candidate = {start, end};
  if ([...variables, ...pending].some(fragment => overlaps(fragment, candidate))) {
    current.removeAllRanges();
    return toast("Выделение пересекается с занятым фрагментом.", true);
  }
  if (docx && !paragraphs.some(([left, right]) => left <= start && end <= right)) {
    current.removeAllRanges();
    return toast("Выделите фрагмент внутри одного абзаца Word.", true);
  }
  if (start === end) return;
  selection = candidate;
  const rect = range.getBoundingClientRect();
  const popover = $("confirmSelection");
  popover.classList.remove("hidden");
  const x = event.type === "pointerup" ? event.clientX : rect.right;
  const y = event.type === "pointerup" ? event.clientY : rect.bottom;
  popover.style.left = Math.max(4, Math.min(x+8, innerWidth-popover.offsetWidth-4))+"px";
  popover.style.top = Math.max(4, y+10+popover.offsetHeight < innerHeight ? y+10 : y-popover.offsetHeight-8)+"px";
}
$("sourceText").addEventListener("pointerup", captureSelection);
$("sourceText").addEventListener("keyup", event => {
  if (event.shiftKey || event.key === "Shift") captureSelection(event);
});
document.addEventListener("pointerdown", event => {
  if (!$("confirmSelection").contains(event.target)) hideConfirmation();
});
window.addEventListener("resize", hideConfirmation);
document.addEventListener("scroll", hideConfirmation, true);
$("acceptFragment").addEventListener("pointerdown", event => event.preventDefault());
$("acceptFragment").onclick = () => {
  if (!selection) return;
  pending.push(selection);
  window.getSelection().removeAllRanges();
  hideConfirmation();
  renderVariables();
  updateSaveButton();
};
$("nameGroup").onclick = () => {
  const chars = Array.from(sourceText);
  hideConfirmation();
  $("selectionPreview").textContent = pending.map(({start,end})=>chars.slice(start,end).join("")).join(" • ");
  $("variableName").value = "";
  $("selectionCard").classList.remove("hidden");
  $("pendingGroup").classList.add("hidden");
  $("variableName").focus();
};
$("cancelSelection").onclick = () => {
  $("selectionCard").classList.add("hidden");
  renderVariables();
};
$("clearGroup").onclick = () => {
  pending = [];
  renderVariables();
  updateSaveButton();
};
$("addVariable").onclick = () => {
  const name = $("variableName").value.trim();
  if (!/^[A-Za-zА-Яа-яЁё0-9 _-]{1,80}$/.test(name)) {
    return toast("Используйте буквы, цифры, пробелы, дефис или подчёркивание.", true);
  }
  if (variables.some(v=>v.name.toLocaleLowerCase()===name.toLocaleLowerCase())) {
    return toast("Переменная с таким названием уже существует.", true);
  }
  variables.push(...pending.map(fragment=>({...fragment, name})));
  pending = [];
  $("selectionCard").classList.add("hidden");
  renderVariables();
  updateSaveButton();
  $("sourceText").focus({preventScroll: true});
  toast("Переменная добавлена.");
};
document.addEventListener("keydown", event => {
  if (event.key !== "Enter" || event.repeat || event.isComposing || event.defaultPrevented ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || document.querySelector("dialog[open]")) return;

  const target = event.target;
  let action;
  if (!$("fillModal").classList.contains("hidden")) {
    if (target.matches?.(".inline-field")) {
      event.preventDefault();
      $("fillForm").requestSubmit();
    }
    return;
  }
  if ($("createView").classList.contains("hidden")) return;
  if (target === $("variableName")) {
    action = $("addVariable");
  } else if (!target.closest?.("input, textarea, select, button, a, [contenteditable=true]")) {
    if (selection) action = $("acceptFragment");
    else if (!$("pendingGroup").classList.contains("hidden")) action = $("nameGroup");
    else if (!$("saveTemplate").disabled && !$("documentArea").classList.contains("hidden")) action = $("saveTemplate");
  }
  if (action) {
    event.preventDefault();
    action.click();
  }
});
$("toggleEdit").onclick = () => {
  const editor = $("editText");
  const opening = editor.classList.contains("hidden");
  if (opening) editor.value = sourceText;
  else {
    sourceText = editor.value;
    $("charCount").textContent = Array.from(sourceText).length.toLocaleString("ru-RU")+" символов";
  }
  editor.classList.toggle("hidden", !opening);
  $("sourceText").classList.toggle("hidden", opening);
  $("toggleEdit").textContent = opening ? "Применить изменения" : "Редактировать текст";
  renderVariables();
  if (opening) editor.focus();
};
function renderVariables() {
  const names = [...new Set(variables.map(v=>v.name))];
  const chars = Array.from(sourceText);
  $("variableCount").textContent=names.length;
  $("pendingCount").textContent="Фрагментов в группе: "+pending.length;
  $("pendingGroup").classList.toggle("hidden", !pending.length || !$("selectionCard").classList.contains("hidden"));
  $("toggleEdit").classList.toggle("hidden", Boolean(docx || variables.length || pending.length));
  renderDocument($("sourceText"), sourceText, [...variables,...pending], (v, text)=>{
    const mark = document.createElement("mark");
    mark.className = v.name ? "occupied-fragment" : "pending-fragment";
    mark.textContent = text;
    if (v.name) mark.title = v.name;
    return mark;
  }, pageBreaks);
  $("navCount").textContent=document.querySelectorAll(".template-card").length;
  $("emptyVariables").classList.toggle("hidden",variables.length>0);
  $("variableList").innerHTML="";
  names.forEach((name,i)=>{
    const item=document.createElement("div");item.className="variable-item";
    const number=document.createElement("div");number.className="variable-number";number.textContent=String(i+1).padStart(2,"0");
    const meta=document.createElement("div");meta.className="variable-meta";
    const title=document.createElement("b");title.textContent=name;
    const sample=document.createElement("small");sample.textContent=variables.filter(v=>v.name===name).map(v=>chars.slice(v.start,v.end).join("")).join(" • ");
    meta.append(title,sample);
    const del=document.createElement("button");del.className="delete-variable";del.textContent="×";del.title="Удалить переменную";
    del.onclick=()=>{variables=variables.filter(v=>v.name!==name);renderVariables();updateSaveButton()};
    item.append(number,meta,del);$("variableList").append(item);
  });
}
function updateSaveButton() {$("saveTemplate").disabled=!(sourceText.trim()&&variables.length&&!pending.length)}
const saveDialog = $("saveDialog");
const templateName = $("templateName");
const saveError = $("saveError");
const confirmSave = $("confirmSave");
$("saveTemplate").onclick = () => {
  saveError.hidden = true;
  saveDialog.showModal();
  templateName.select();
};
$("cancelSave").onclick = () => saveDialog.close();
saveDialog.addEventListener("cancel", event => {
  if (confirmSave.disabled) event.preventDefault();
});
$("saveForm").onsubmit = async event => {
  event.preventDefault();
  const name = templateName.value.trim();
  if (confirmSave.disabled) return;
  if (!name) {
    saveError.textContent = "Введите название шаблона.";
    saveError.hidden = false;
    templateName.focus();
    return;
  }
  saveError.hidden = true;
  confirmSave.disabled = true;
  $("cancelSave").disabled = true;
  try {
    await api("/api/templates", {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({name,text:sourceText,variables,docx})});
    saveDialog.close();
    templateName.value = "";
    toast("Шаблон сохранён в «Мои шаблоны».");
    sourceText="";variables=[];pending=[];docx=null;paragraphs=[];pageBreaks=[];hideConfirmation();
    $("documentArea").classList.add("hidden");$("uploadZone").classList.remove("hidden");
    $("fileInput").value="";$("fileStatus").textContent="Файл не загружен";
    renderVariables();updateSaveButton();showView("library");
  } catch (error) {
    saveError.textContent = error.message;
    saveError.hidden = false;
  } finally {
    confirmSave.disabled = false;
    $("cancelSave").disabled = false;
  }
};
const library = createRoot($("templatesGrid"));
async function loadTemplates() {
  try {
    const response = await api("/api/templates");
    const items = await response.json();
    $("navCount").textContent = items.length;
    $("emptyLibrary").classList.toggle("hidden", items.length > 0);
    library.render(items.map(item => <TemplateCard key={item.id} item={item}
      onOpen={() => openFillModal(item.id)} onDelete={() => deleteTemplate(item)} />));
  } catch (error) {
    toast(error.message, true);
  }
}

async function deleteTemplate(item) {
  if (!confirm(`Удалить шаблон «${item.name}»?`)) return;
  try {
    await api(`/api/templates/${item.id}`, {method: "DELETE"});
    loadTemplates();
    toast("Шаблон удалён.");
  } catch (error) {
    toast(error.message, true);
  }
}

function TemplateCard({item, onOpen, onDelete}) {
  return <article className="template-card">
    <div className="template-card-top">
      <span className="template-icon" aria-hidden="true">▤</span>
      <button className="delete-card" aria-label="Удалить шаблон" onClick={onDelete}>⋯</button>
    </div>
    <h3>{item.name}</h3>
    <p>{item.variable_count} обязательных полей</p>
    {item.export_count > 0 && <p>Экспортов: {item.export_count} · Последний: {
      new Date(item.last_export_at).toLocaleString("ru-RU")}</p>}
    <div className="tag-row">{item.variables.slice(0, 4).map(name =>
      <span className="tag" key={name}>{name}</span>)}
      {item.variables.length > 4 && <span className="tag">+{item.variables.length - 4}</span>}
    </div>
    <div className="template-card-bottom">
      <span className="template-date">{new Date(item.created_at).toLocaleDateString("ru-RU")}</span>
      <button className="open-template" onClick={onOpen}>Использовать →</button>
    </div>
  </article>;
}

async function openFillModal(id) {
  try{
    const response=await api(`/api/templates/${id}`),data=await response.json();
    activeTemplateId=id;
    fillError.hidden = true;
    validateFill = false;
    $("modalTitle").textContent=data.name;$("fillFields").innerHTML="";
    const format = $("exportFormat");
    format.options[1].disabled = data.format !== "docx";
    format.value = data.format;
    const groups = new Map();
    const fields = new Map();
    const metrics = document.createElement("canvas").getContext("2d");
    metrics.font = "16px Calibri, Arial, sans-serif";
    const standardSize = 16;
    const minSize = 13;
    const maxWidth = 642;
    const container = $("fillFields");
    const renderPages = () => renderDocument(container, data.text, data.variables, renderField,
      data.page_breaks || [], true);
    let redraw = 0;

    function renderField(v, sample) {
      if (fields.has(v.start)) return fields.get(v.start);
      const sampleWidth = sample.split("\n").reduce(
        (width, line)=>Math.max(width, metrics.measureText(line).width), 0);
      const input = document.createElement("input");
      input.dataset.variable = v.name;
      input.autocomplete = "off";
      const placeholderWidth = Math.min(280, Math.ceil(metrics.measureText(v.name).width) + 8);
      input.className = "inline-field";
      input.required = true;
      input.placeholder = v.name;
      input.setAttribute("aria-label", v.name);
      const applySize = () => {
        const valueWidth = metrics.measureText(input.value).width;
        const horizontalPadding = 8;
        const width = Math.min(maxWidth, Math.max(24, placeholderWidth, Math.ceil(sampleWidth) + horizontalPadding,
          Math.ceil(valueWidth * minSize / standardSize) + horizontalPadding));
        const changed = input.style.width !== width + "px";
        input.style.width = width + "px";
        input.style.fontSize = Math.max(minSize, Math.min(standardSize,
          standardSize * (width - horizontalPadding) / Math.max(1, valueWidth))) + "px";
        return changed;
      };
      applySize();
      fields.set(v.start, input);
      const group = groups.get(v.name) || [];
      group.push({input, applySize});
      groups.set(v.name, group);
      input.oninput = () => {
        let changed = false;
        for (const field of group) {
          if (field.input !== input) field.input.value = input.value;
          changed = field.applySize() || changed;
        }
        if (validateFill) showMissingFields();
        if (!changed || redraw) return;
        redraw = requestAnimationFrame(() => {
          redraw = 0;
          if (activeTemplateId !== id || !container.contains(input)) return;
          const focused = document.activeElement;
          const focusedField = container.contains(focused) && focused instanceof HTMLInputElement;
          const caret = focusedField ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection] : [];
          renderPages();
          if (focusedField) {
            focused.focus({preventScroll: true});
            focused.setSelectionRange(...caret);
            focused.scrollIntoView({block: "nearest", inline: "nearest"});
          }
        });
      };
      return input;
    }

    renderPages();
    $("fillFields").scrollTop = 0;
    $("fillModal").classList.remove("hidden");
  }catch(e){toast(e.message,true)}
}
function closeModal(){$("fillModal").classList.add("hidden");activeTemplateId=null}
$("closeModal").onclick=$("cancelModal").onclick=closeModal;
$("fillModal").addEventListener("click",e=>{if(e.target===$("fillModal"))closeModal()});
const fillError = $("fillError");
let validateFill = false;
function showMissingFields() {
  let missing = false;
  for (const field of $("fillFields").querySelectorAll(".inline-field")) {
    const empty = !field.value.trim();
    if (empty) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
    missing = missing || empty;
  }
  const message = "Заполните все поля, выделенные красным, и повторите скачивание.";
  if (missing && fillError.textContent !== message) fillError.textContent = message;
  fillError.hidden = !missing;
  return missing;
}
let downloading = false;
$("fillForm").onsubmit=async e=>{
  e.preventDefault();if(!activeTemplateId || downloading)return;
  validateFill = true;
  if (showMissingFields()) return;
  const values = Object.fromEntries(
    Array.from($("fillFields").querySelectorAll(".inline-field"), field =>
      [field.dataset.variable, field.value])
  );
  const format=$("exportFormat").value;
  downloading = true;
  try{
    const response=await api(`/api/templates/${activeTemplateId}/generate`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({values,format})});
    const blob=await response.blob(),url=URL.createObjectURL(blob);
    const a=document.createElement("a");a.href=url;a.download=(response.headers.get("content-disposition")||"").match(/filename="?([^";]+)/)?.[1] || `document.${format}`;document.body.append(a);a.click();a.remove();URL.revokeObjectURL(url);
    closeModal();loadTemplates();toast("Документ сформирован и скачан.");
  }catch(error){
    fillError.textContent = error.message;
    fillError.hidden = false;
  } finally {
    downloading = false;
  }
};
loadTemplates();
