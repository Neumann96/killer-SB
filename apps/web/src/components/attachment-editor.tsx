"use client";
import { useEffect, useRef, useState } from "react";
import {
  File,
  Image,
  Music2,
  Trash2,
  Upload,
  Video,
  X,
  Paperclip,
} from "lucide-react";
import {
  attachmentSchema,
  mediaMaxBytes,
  type Attachment,
  type Block,
  type MediaKind,
} from "@killer-sb/domain";
import { useEditor } from "@/lib/editor-store";
import { collaborationClient } from "@/lib/collaboration-client";

const types = [
  {
    kind: "image",
    label: "Фото",
    icon: Image,
    accept: "image/jpeg,image/png,image/webp",
    hint: "JPG, PNG, WebP · до 10 МБ",
  },
  {
    kind: "video",
    label: "Видео",
    icon: Video,
    accept: ".mp4,.m4v,video/mp4",
    hint: "MP4 · до 50 МБ",
  },
  {
    kind: "audio",
    label: "Аудио",
    icon: Music2,
    accept: ".mp3,.m4a,audio/mpeg,audio/mp4",
    hint: "MP3, M4A · до 50 МБ",
  },
  {
    kind: "file",
    label: "Файл",
    icon: File,
    accept: undefined,
    hint: "Любой формат · до 50 МБ",
  },
] as const;
function fileSize(size: number) {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} КБ`
    : `${(size / 1024 / 1024).toLocaleString("ru", { maximumFractionDigits: 1 })} МБ`;
}

export function AttachmentEditor({
  block,
  editable,
}: {
  block: Block;
  editable: boolean;
}) {
  const input = useRef<HTMLInputElement>(null),
    request = useRef<XMLHttpRequest | null>(null);
  const [progress, setProgress] = useState<number | null>(null),
    [error, setError] = useState<string | null>(null),
    [dragging, setDragging] = useState(false);
  const kind = block.attachment?.kind ?? "image",
    type = types.find((item) => item.kind === kind)!;
  const change = (attachment: Attachment | null) =>
    useEditor.getState().updateBlock(block.id, { attachment });
  function cancel() {
    const xhr = request.current;
    request.current = null;
    xhr?.abort();
    setProgress(null);
  }
  useEffect(
    () => () => {
      const xhr = request.current;
      request.current = null;
      xhr?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!editable) cancel();
  }, [editable]);
  async function upload(file?: globalThis.File) {
    if (!editable || !file) return;
    cancel();
    setError(null);
    if (!file.size) {
      setError("Выберите непустой файл.");
      return;
    }
    if (file.size > mediaMaxBytes[kind]) {
      setError(
        `Максимальный размер ${kind === "image" ? "фото — 10" : "файла — 50"} МБ.`,
      );
      return;
    }
    try {
      const client = collaborationClient();
      if (!client) throw new Error("Войдите в проект перед загрузкой.");
      const context = client.mediaUploadContext(block.id);
      const query = new URLSearchParams({
        projectId: context.projectId,
        documentId: context.documentId,
        blockId: block.id,
        kind,
      });
      const xhr = new XMLHttpRequest();
      request.current = xhr;
      xhr.open("POST", `/api/media?${query}`);
      xhr.timeout = 300000;
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
      xhr.setRequestHeader("X-Editor-Id", context.editorId);
      xhr.setRequestHeader("X-Lease-Token", context.token);
      const fail = (message: string) => {
        if (request.current !== xhr) return;
        request.current = null;
        setProgress(null);
        setError(message);
      };
      xhr.upload.onprogress = (event) => {
        if (request.current === xhr && event.lengthComputable)
          setProgress(
            Math.min(100, Math.round((event.loaded / event.total) * 100)),
          );
      };
      xhr.onerror = () =>
        fail("Не удалось загрузить файл. Проверьте соединение и повторите.");
      xhr.ontimeout = () =>
        fail("Загрузка заняла слишком много времени. Повторите попытку.");
      xhr.onabort = () => {
        if (request.current === xhr) {
          request.current = null;
          setProgress(null);
        }
      };
      xhr.onload = () => {
        if (request.current !== xhr) return;
        try {
          const data = JSON.parse(xhr.responseText);
          if (xhr.status < 200 || xhr.status >= 300)
            throw new Error(data.error ?? "Не удалось загрузить файл.");
          const attachment = attachmentSchema.parse(data.attachment),
            current = useEditor.getState();
          if (
            current.activeSheetId !== context.documentId ||
            current.remote?.project.id !== context.projectId ||
            current.selectedId !== block.id ||
            current.remote.leaseState !== "owned"
          )
            throw new Error(
              "Блок больше не открыт для редактирования. Загрузите файл заново.",
            );
          change(attachment);
          request.current = null;
          setProgress(null);
        } catch (error) {
          fail(
            error instanceof Error
              ? error.message
              : "Не удалось загрузить файл.",
          );
        }
      };
      setProgress(0);
      xhr.send(file);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Не удалось загрузить файл.",
      );
      setProgress(null);
    }
  }
  return (
    <div className="attachment-editor">
      <div className="attachment-types">
        {types.map((item) => (
          <button
            type="button"
            key={item.kind}
            className={kind === item.kind ? "active" : ""}
            aria-pressed={kind === item.kind}
            disabled={!editable}
            onClick={() => {
              if (block.attachment?.kind === item.kind) return;
              cancel();
              setError(null);
              change({
                kind: item.kind,
                url: block.attachment?.mediaId
                  ? ""
                  : (block.attachment?.url ?? ""),
              });
            }}
          >
            <item.icon size={18} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      <input
        ref={input}
        type="file"
        className="media-file-input"
        aria-label="Файл с устройства"
        accept={type.accept}
        disabled={!editable}
        onChange={(event) => {
          void upload(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      {progress !== null ? (
        <div className="media-upload-progress" role="status" aria-live="polite">
          <div>
            <span>
              {progress === 100
                ? "Сохраняем файл…"
                : `Загружаем · ${progress}%`}
            </span>
            <button
              type="button"
              onClick={cancel}
              aria-label="Отменить загрузку"
            >
              <X size={16} />
            </button>
          </div>
          <progress max={100} value={progress} aria-label="Загрузка файла" />
        </div>
      ) : (
        <>
          {block.attachment?.mediaId && (
            <div className="media-file-card">
              {kind === "image" && (
                <img
                  className="media-image-preview"
                  src={block.attachment.url}
                  alt={block.attachment.name ?? "Прикреплённое фото"}
                />
              )}
              {kind === "video" && (
                <video
                  className="media-video-preview"
                  src={block.attachment.url}
                  controls
                  preload="metadata"
                />
              )}
              {kind === "audio" && (
                <audio src={block.attachment.url} controls preload="metadata" />
              )}
              <a
                href={block.attachment.url}
                target="_blank"
                rel="noreferrer"
                className="media-file-name"
              >
                <Paperclip size={16} />
                <span>{block.attachment.name ?? "Вложение"}</span>
                {block.attachment.size && (
                  <small>{fileSize(block.attachment.size)}</small>
                )}
              </a>
            </div>
          )}
          <div
            className={`media-upload-zone${dragging ? " is-dragging" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              if (editable) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void upload(event.dataTransfer.files[0]);
            }}
          >
            <button
              type="button"
              className="media-upload-button"
              disabled={!editable}
              onClick={() => input.current?.click()}
            >
              <Upload size={17} />
              {block.attachment?.mediaId
                ? "Заменить файл"
                : "Загрузить с устройства"}
            </button>
            <span>или перетащите файл сюда</span>
            <small>{type.hint}</small>
          </div>
        </>
      )}
      {error && (
        <p className="media-upload-error" role="alert">
          {error}
        </p>
      )}
      <details
        className="media-link-source"
        open={Boolean(block.attachment?.url && !block.attachment.mediaId)}
      >
        <summary>Добавить по ссылке</summary>
        <label className="editor-label" htmlFor="attachment-url">
          Ссылка на{" "}
          {
            (
              {
                image: "изображение",
                video: "видео",
                audio: "аудио",
                file: "файл",
              } satisfies Record<MediaKind, string>
            )[kind]
          }
        </label>
        <input
          id="attachment-url"
          type="url"
          value={block.attachment?.mediaId ? "" : (block.attachment?.url ?? "")}
          placeholder="https://…"
          maxLength={2048}
          disabled={!editable || progress !== null}
          onChange={(event) => change({ kind, url: event.target.value })}
        />
      </details>
      {block.attachment && (
        <button
          type="button"
          className="text-button media-remove"
          disabled={!editable}
          onClick={() => {
            cancel();
            setError(null);
            change(null);
          }}
        >
          <Trash2 size={13} />
          Убрать вложение
        </button>
      )}
    </div>
  );
}
