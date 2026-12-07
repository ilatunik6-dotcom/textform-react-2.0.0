import React, { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { version } from "../package.json";
import "./style.css";

function Help() {
  const dialog = useRef(null);
  return <>
    <button type="button" className="sidebar-bottom help-button"
      onClick={() => dialog.current.showModal()} aria-haspopup="dialog">
      <span className="help-icon" aria-hidden="true">?</span>
      <b>Нужна помощь?</b>
    </button>
    <dialog ref={dialog} className="help-dialog" aria-labelledby="help-title">
      <h2 id="help-title">Как пользоваться ТекстФорм</h2>
      <ol>
        <li>Загрузите файл TXT или DOCX. Выделите текст и нажмите Enter, чтобы добавить фрагмент.</li>
        <li>Выделите остальные фрагменты с тем же значением. Нажмите Enter без выделения, введите имя переменной и снова нажмите Enter.</li>
        <li>Нажмите Enter в редакторе, введите название шаблона и подтвердите сохранение клавишей Enter.</li>
        <li>Откройте шаблон в библиотеке, заполните поля, выберите формат и нажмите Enter в поле документа, чтобы скачать результат.</li>
      </ol>
      <form method="dialog"><button className="btn btn-primary" autoFocus>Закрыть</button></form>
    </dialog>
  </>;
}

function App() {
  useEffect(() => { import("./editor.jsx"); }, []);
  return <>

  <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">Т</div><div><b>ТекстФорм</b><small>Конструктор шаблонов</small></div></div>
      <div className="nav-label">РАБОЧЕЕ ПРОСТРАНСТВО</div>
      <button className="nav-item active" data-view="create"><span>＋</span> Создать шаблон</button>
      <button className="nav-item" data-view="library"><span>▤</span> Мои шаблоны <span className="nav-count" id="navCount">0</span></button>
      <Help />
    </aside>

    <main className="main">
      <header className="topbar"><div><span className="eyebrow">РАБОЧАЯ ОБЛАСТЬ</span><h1 id="pageTitle">Создать шаблон</h1></div><div className="user-chip"><div className="avatar">П</div><span>Пользователь</span></div></header>

      <section id="createView" className="view">
        <div className="intro"><div><h2>Превратите документ в шаблон</h2><p>Загрузите текстовый файл и отметьте данные, которые будут меняться при каждом использовании.</p></div><div className="step-pill"><span className="step-dot"></span> Шаг 1 из 2</div></div>

        <div className="workspace-grid">
          <div className="panel editor-panel">
            <div className="panel-heading"><div><span className="panel-icon">▤</span><b>Исходный документ</b></div><span className="muted" id="fileStatus">Файл не загружен</span></div>
            <div className="upload-zone" id="uploadZone">
              <div className="upload-symbol">↑</div><b>Перетащите TXT или DOCX сюда</b><span>или выберите файл на компьютере</span>
              <label className="btn btn-secondary file-label">Выбрать файл<input type="file" id="fileInput" accept=".txt,.docx" hidden /></label>
              <small>TXT (UTF-8) или DOCX · до 2 МБ</small>
            </div>
            <div className="document-area hidden" id="documentArea">
              <div className="document-toolbar"><span className="file-badge" id="fileBadge">TXT</span><b id="documentName">document.txt</b><span className="muted">Выделите текст мышью</span><button className="text-button" id="replaceFile">Заменить файл</button></div>
              <div id="sourceText" className="document-pages" tabIndex="0"></div>
              <textarea id="editText" className="hidden" aria-label="Исходный текст"></textarea>
              <button type="button" className="text-button" id="toggleEdit">Редактировать текст</button>
              <div id="confirmSelection" className="selection-popover hidden">
                <button type="button" className="btn btn-primary" id="acceptFragment">Добавить фрагмент</button>
              </div>
              <div className="editor-footer"><span id="charCount">0 символов</span><span>Выделите фрагмент → создайте переменную</span></div>
            </div>
          </div>

          <div className="panel variables-panel">
            <div className="panel-heading"><div><span className="panel-icon purple">✳</span><b>Переменные</b></div><span className="counter" id="variableCount">0</span></div>
            <p className="panel-description">Подтвердите каждый фрагмент, затем дайте всей группе одно имя.</p>
            <div id="emptyVariables" className="empty-state"><div className="empty-art">✳</div><b>Пока нет переменных</b><span>Загрузите документ и выделите<br />в нём фрагмент текста.</span></div>
            <div id="variableList" className="variable-list"></div>
            <div id="pendingGroup" className="selection-card hidden"><b id="pendingCount"></b><button type="button" className="btn btn-primary full" id="nameGroup">Назвать переменную</button><button type="button" className="text-button cancel-selection" id="clearGroup">Сбросить выделения</button></div><div className="selection-card hidden" id="selectionCard"><div className="selection-head"><span className="selection-indicator"></span><b>Фрагменты переменной</b></div><div className="selection-preview" id="selectionPreview"></div><label htmlFor="variableName">Название переменной</label><input id="variableName" type="text" autoComplete="off" maxLength="80" /><button className="btn btn-primary full" id="addVariable">＋ Добавить переменную</button><button className="text-button cancel-selection" id="cancelSelection">Отмена</button></div>
            <div className="variables-hint"><span>ⓘ</span> Пересекающиеся выделения запрещены. Каждая переменная должна иметь уникальное название.</div>
          </div>
        </div>
        <div className="bottom-actions"><div className="autosave-note"><span className="status-dot"></span> Шаблон сохранится в вашем пространстве</div><button className="btn btn-primary" id="saveTemplate" disabled>Сохранить шаблон <span>→</span></button></div>
      </section>

      <section id="libraryView" className="view hidden">
        <div className="intro"><div><h2>Ваша библиотека шаблонов</h2><p>Выберите шаблон, чтобы заполнить переменные и сформировать новый документ.</p></div><button className="btn btn-primary" id="newTemplate">＋ Новый шаблон</button></div>
        <div id="templatesGrid" className="templates-grid"></div>
        <div id="emptyLibrary" className="library-empty hidden"><div className="empty-art">▤</div><h3>Здесь пока пусто</h3><p>Создайте первый шаблон — это займёт всего пару минут.</p><button className="btn btn-primary" id="emptyCreate">Создать шаблон</button></div>
      </section>
    </main>
  </div>

  <div className="modal-backdrop hidden" id="fillModal">
    <div className="modal">
      <div className="modal-top"><div><span className="eyebrow">ЗАПОЛНЕНИЕ ШАБЛОНА</span><h2 id="modalTitle">Название шаблона</h2></div><button className="close-btn" id="closeModal">×</button></div>
      <p className="modal-subtitle">Заполните обязательные поля. На их месте в документе появятся указанные значения.</p>
      <p className="fill-error" id="fillError" role="alert" hidden></p>
      <form id="fillForm" noValidate autoComplete="off"><div id="fillFields" className="document-pages"></div><div className="modal-actions"><label>Формат <select id="exportFormat"><option value="txt">TXT</option><option value="docx">DOCX</option></select></label><button type="button" className="btn btn-secondary" id="cancelModal">Отмена</button><button type="submit" className="btn btn-primary">Сформировать и скачать <span>↓</span></button></div></form>
    </div>
  </div>
  <dialog id="saveDialog" aria-labelledby="saveTitle">
    <form id="saveForm" autoComplete="off">
      <h2 id="saveTitle">Сохранить шаблон</h2>
      <label htmlFor="templateName">Название шаблона</label>
      <input id="templateName" name="name" maxLength="100" required autoFocus />
      <p id="saveError" role="alert" hidden></p>
      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" id="cancelSave">Отмена</button>
        <button type="submit" className="btn btn-primary" id="confirmSave">Сохранить</button>
      </div>
    </form>
  </dialog>
  <small className="app-version" aria-label={`Версия ${version}`}>v{version}</small>
  <div id="toast" className="toast"></div>
  </>;
}

createRoot(document.getElementById("root")).render(<App />);
