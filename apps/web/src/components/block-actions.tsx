"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { LoaderCircle, Mail, MoreHorizontal } from "lucide-react";
import type { Broadcast } from "@killer-sb/domain/broadcasts";
import { useEditor } from "@/lib/editor-store";
import { collaborationClient } from "@/lib/collaboration-client";

export function BlockActions({
  blockId,
  title,
}: {
  blockId: string;
  title: string;
}) {
  const router = useRouter();
  const editable = useEditor((s) =>
    Boolean(s.ready && s.remote?.project.permissions.edit && !s.storageMessage),
  );
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const requestId = useRef<string | null>(null);
  const inFlight = useRef(false);
  const [position, setPosition] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!position) return;
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
    function outside(event: PointerEvent) {
      if (
        !menu.current?.contains(event.target as Node) &&
        !trigger.current?.contains(event.target as Node)
      )
        setPosition(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setPosition(null);
      trigger.current?.focus();
    }
    const close = () => setPosition(null);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", close);
    };
  }, [position]);
  async function create() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const state = useEditor.getState(),
        client = collaborationClient();
      const projectId = state.remote?.project.id,
        documentId = state.activeSheetId;
      if (!projectId || !client) throw new Error("Дождитесь загрузки проекта.");
      await client.flush();
      const current = useEditor.getState();
      if (
        current.remote?.project.id !== projectId ||
        current.activeSheetId !== documentId
      )
        throw new Error("Лист изменился. Повторите создание рассылки.");
      requestId.current ??= crypto.randomUUID();
      const response = await fetch(
        `/api/broadcasts/from-block?projectId=${encodeURIComponent(projectId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            documentId,
            blockId,
            revision: client.documentRevision,
            requestId: requestId.current,
          }),
        },
      );
      const result = (await response.json()) as {
        broadcast?: Broadcast;
        error?: string;
      };
      if (!response.ok || !result.broadcast) {
        if (response.status === 409) requestId.current = null;
        throw new Error(result.error ?? "Не удалось создать рассылку.");
      }
      setPosition(null);
      requestId.current = null;
      router.push(
        `/broadcasts?broadcast=${encodeURIComponent(result.broadcast.id)}&edit=1`,
      );
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Не удалось создать рассылку.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="block-menu-trigger nodrag nopan"
        aria-label={`Действия блока «${title}»`}
        aria-haspopup="menu"
        aria-expanded={Boolean(position)}
        disabled={!editable || busy}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          if (position) {
            setPosition(null);
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          setError("");
          setPosition({
            top: Math.min(rect.bottom + 8, window.innerHeight - 150),
            left: Math.max(
              8,
              Math.min(rect.right - 240, window.innerWidth - 248),
            ),
          });
        }}
      >
        <MoreHorizontal size={18} />
      </button>
      {position &&
        createPortal(
          <div
            ref={menu}
            className="block-actions-menu"
            role="menu"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            aria-label={`Действия блока «${title}»`}
            style={position}
          >
            <button
              role="menuitem"
              type="button"
              disabled={busy}
              onClick={() => void create()}
            >
              {busy ? (
                <LoaderCircle size={18} className="spin" />
              ) : (
                <Mail size={18} />
              )}
              {busy ? "Создаём рассылку…" : "Сделать рассылку"}
            </button>
            {error && <p role="alert">{error}</p>}
          </div>,
          document.body,
        )}
    </>
  );
}
