"use client";
import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  CheckCircle2,
  FileCheck2,
  Pencil,
  Play,
  Plus,
  Redo2,
  Undo2,
  Workflow,
} from "lucide-react";
import { serializeWorkspace, useEditor } from "@/lib/editor-store";
import { collaborationClient } from "@/lib/collaboration-client";
import { historyShortcut } from "@/lib/history-shortcuts";
import { FlowCanvas } from "./flow-canvas";
import { BlockEditor } from "./block-editor";
import { Dialog, IconButton } from "./ui";
import { useWorkspace } from "./workspace-context";

function SaveState() {
  const status = useEditor((s) => s.saveStatus);
  const label = {
    loading: "Загрузка",
    pending: "Сохраняется",
    saved: "Сохранено",
    error: "Ошибка сохранения",
    conflict: "Изменено в другой вкладке",
  }[status];
  return (
    <span
      className={`compact-save save-${status}`}
      title={label}
      role="status"
      aria-label={label}
    >
      <CheckCircle2 size={14} />
      {status === "error" || status === "conflict" ? label : null}
    </span>
  );
}

export function EditorPage() {
  const { notify, showTest } = useWorkspace();
  const remote = useEditor((s) => s.remote);
  const editable = remote?.project.permissions.edit ?? false;
  const ready = useEditor((s) => s.ready);
  const sheets = useEditor((s) => s.sheets);
  const activeId = useEditor((s) => s.activeSheetId);
  const title = useEditor((s) => s.flow.title);
  const publication = useEditor((s) => s.publication);
  const storageMessage = useEditor((s) => s.storageMessage);
  const saveStatus = useEditor((s) => s.saveStatus);
  const canUndo = useEditor((s) =>
    Boolean(s.remote && s.remote.undo > 0 && s.remote.project.permissions.edit),
  );
  const canRedo = useEditor((s) =>
    Boolean(s.remote && s.remote.redo > 0 && s.remote.project.permissions.edit),
  );
  const [modal, setModal] = useState<"sheet" | "rename" | "version" | null>(
    null,
  );
  const [sheetName, setSheetName] = useState("");
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!ready || !editable) return;
      const target =
        e.target instanceof Element ? e.target : document.activeElement;
      const action = historyShortcut(e, {
        textField: Boolean(
          target?.closest(
            "input, textarea, select, [contenteditable]:not([contenteditable=false])",
          ),
        ),
        blockEditor: Boolean(target?.closest(".block-editor")),
        modalOpen: Boolean(document.querySelector("dialog[open]")),
      });
      if (action) {
        e.preventDefault();
        useEditor.getState()[action]();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [ready, editable]);
  async function exportProject() {
    let workspace;
    try {
      workspace =
        (await collaborationClient()?.exportProject()) ??
        serializeWorkspace(useEditor.getState());
    } catch {
      workspace = {
        schemaVersion: 2,
        activeSheetId: useEditor.getState().activeSheetId,
        sheets: [
          {
            id: useEditor.getState().activeSheetId,
            flow: useEditor.getState().flow,
            publication: useEditor.getState().publication,
          },
        ],
      };
      notify("Сервер недоступен. Скачан текущий лист с вашими правками.");
    }
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(workspace, null, 2)], {
        type: "application/json",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "flowbot-project.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <>
      <>
        <div className="sheets-toolbar">
          <div className="sheet-tabs" role="tablist" aria-label="Листы воронки">
            {sheets.map((sheet) => (
              <button
                key={sheet.id}
                role="tab"
                aria-selected={sheet.id === activeId}
                className={sheet.id === activeId ? "active" : ""}
                onClick={() => useEditor.getState().switchSheet(sheet.id)}
                onDoubleClick={() => {
                  if (!editable || sheet.id !== activeId) return;
                  useEditor.getState().switchSheet(sheet.id);
                  setSheetName(
                    sheet.id === activeId ? title : sheet.flow.title,
                  );
                  setModal("rename");
                }}
              >
                <Workflow size={13} />
                <span>{sheet.id === activeId ? title : sheet.flow.title}</span>
                {sheet.id === activeId && editable && (
                  <Pencil
                    size={10}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSheetName(title);
                      setModal("rename");
                    }}
                  />
                )}
              </button>
            ))}
          </div>
          <IconButton
            label="Создать лист"
            disabled={!editable}
            onClick={() => {
              setSheetName(`Лист ${sheets.length + 1}`);
              setModal("sheet");
            }}
          >
            <Plus size={17} />
          </IconButton>
          <div className="sheet-toolbar-space" />
          <SaveState />
          <IconButton
            label="Отменить (Ctrl+Z)"
            disabled={!canUndo}
            onClick={() => useEditor.getState().undo()}
          >
            <Undo2 size={16} />
          </IconButton>
          <IconButton
            label="Повторить (Ctrl+Shift+Z)"
            disabled={!canRedo}
            onClick={() => useEditor.getState().redo()}
          >
            <Redo2 size={16} />
          </IconButton>
          <IconButton
            label="Сохранённая версия"
            disabled={!publication}
            onClick={() => setModal("version")}
          >
            <FileCheck2 size={16} />
          </IconButton>
          <IconButton label="Скачать проект JSON" onClick={exportProject}>
            <ArrowDownToLine size={16} />
          </IconButton>
        </div>
        {storageMessage && (
          <div className="storage-warning" role="alert">
            {storageMessage}
            <button onClick={() => void collaborationClient()?.retrySave()}>
              Повторить
            </button>
            <button onClick={exportProject}>Экспортировать</button>
            {saveStatus === "conflict" && (
              <button
                title="Сначала скачается файл с вашими правками"
                onClick={() => void collaborationClient()?.recoverShared()}
              >
                Открыть общую версию
              </button>
            )}
          </div>
        )}
        <div className="editor-workarea">
          <FlowCanvas key={activeId} />
          <BlockEditor />
        </div>
      </>
      {(modal === "sheet" || modal === "rename") && (
        <Dialog
          title={modal === "sheet" ? "Новый лист" : "Название листа"}
          onClose={() => setModal(null)}
        >
          <form
            className="dialog-content"
            onSubmit={(e) => {
              e.preventDefault();
              modal === "sheet"
                ? useEditor.getState().createSheet(sheetName)
                : useEditor.getState().rename(sheetName.trim());
              setModal(null);
            }}
          >
            <label className="editor-label" htmlFor="sheet-name">
              Название
            </label>
            <input
              id="sheet-name"
              autoFocus
              maxLength={100}
              value={sheetName}
              onChange={(e) => setSheetName(e.target.value)}
              required
            />
            <div className="dialog-actions">
              <button
                className="button"
                type="button"
                onClick={() => setModal(null)}
              >
                Отмена
              </button>
              <button
                className="button button-dark"
                disabled={!sheetName.trim()}
              >
                {modal === "sheet" ? "Создать лист" : "Сохранить"}
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {modal === "version" && publication && (
        <Dialog
          title={`Версия ${publication.number}`}
          onClose={() => setModal(null)}
        >
          <div className="dialog-content">
            <p className="dialog-description">
              {publication.flow.title} · {publication.flow.nodes.length} блоков.
              Правки листа не меняют сохранённую версию.
            </p>
            <button
              className="button button-dark"
              onClick={() => {
                showTest(structuredClone(publication.flow));
                setModal(null);
              }}
            >
              <Play size={14} />
              Тест версии
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
