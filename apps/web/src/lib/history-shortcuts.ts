type HistoryKey = Pick<
  KeyboardEvent,
  | "key"
  | "code"
  | "ctrlKey"
  | "metaKey"
  | "altKey"
  | "shiftKey"
  | "isComposing"
  | "defaultPrevented"
>;

export function historyShortcut(
  event: HistoryKey,
  context: { textField: boolean; blockEditor: boolean; modalOpen: boolean },
): "undo" | "redo" | null {
  if (
    !(event.ctrlKey || event.metaKey) ||
    event.altKey ||
    event.isComposing ||
    event.defaultPrevented ||
    context.modalOpen ||
    (context.textField && !context.blockEditor)
  )
    return null;
  const key = event.key.toLowerCase();
  // `key` is "я" with a Russian layout; `code` identifies the physical Z key.
  if (event.code === "KeyZ" || key === "z" || key === "я")
    return event.shiftKey ? "redo" : "undo";
  if (event.code === "KeyY" || key === "y" || key === "н") return "redo";
  return null;
}
