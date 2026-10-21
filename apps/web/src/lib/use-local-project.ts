"use client";

import { useEffect } from "react";
import { STORAGE_KEY, serializeWorkspace, useEditor } from "./editor-store";

export function useLocalProject() {
  useEffect(() => {
    if (useEditor.getState().remote) return;
    useEditor.getState().hydrate();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      const state = useEditor.getState();
      if (
        !state.ready ||
        state.storageMessage ||
        state.saveStatus !== "pending"
      )
        return;
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify(serializeWorkspace(state)),
        );
        state.setSaveStatus("saved");
      } catch {
        state.setSaveStatus("error");
      }
    };
    const unsubscribe = useEditor.subscribe((state, previous) => {
      if (
        state.flow === previous.flow &&
        state.publication === previous.publication &&
        state.activeSheetId === previous.activeSheetId
      )
        return;
      clearTimeout(timeout);
      if (state.storageMessage) {
        state.setSaveStatus("error");
        return;
      }
      timeout = setTimeout(save, 450);
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY && event.newValue !== null) {
        clearTimeout(timeout);
        useEditor.setState({
          saveStatus: "conflict",
          storageMessage:
            "Схема изменена в другой вкладке. Экспортируйте свои правки, затем перезагрузите страницу. Автосохранение приостановлено.",
        });
      }
    };
    const onUnload = (event: BeforeUnloadEvent) => {
      save();
      const state = useEditor.getState();
      if (state.saveStatus === "error" || state.saveStatus === "conflict") {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("pagehide", save);
    return () => {
      save();
      clearTimeout(timeout);
      unsubscribe();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("pagehide", save);
    };
  }, [useEditor]);
}
