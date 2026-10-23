"use client";
import { ArrowRight, ExternalLink, Paperclip } from "lucide-react";
import type { Broadcast } from "@killer-sb/domain/broadcasts";
import { isTelegramUrl } from "@killer-sb/domain/telegram-text";
import { TelegramText } from "./telegram-text";

export function BroadcastMessage({
  message,
}: {
  message: Pick<Broadcast, "text" | "textFormat" | "attachment" | "buttons">;
}) {
  const attachment = message.attachment;
  const mediaUrl =
    attachment &&
    (/^\/api\/media\/[a-f\d-]+$/i.test(attachment.url) ||
      /^https:\/\//i.test(attachment.url))
      ? attachment.url
      : null;
  return (
    <div className="broadcast-message-preview">
      {attachment && (
        <div className="broadcast-message-media">
          {mediaUrl && attachment.kind === "image" ? (
            <img src={mediaUrl} alt={attachment.name || "Фото из блока"} />
          ) : mediaUrl && attachment.kind === "video" ? (
            <video controls preload="metadata" src={mediaUrl} />
          ) : mediaUrl && attachment.kind === "audio" ? (
            <audio controls preload="metadata" src={mediaUrl} />
          ) : mediaUrl ? (
            <a href={mediaUrl} target="_blank" rel="noopener noreferrer">
              <Paperclip size={16} />
              {attachment.name || "Файл"}
            </a>
          ) : (
            <span>
              <Paperclip size={16} />
              {attachment.name || "Вложение"}
            </span>
          )}
        </div>
      )}
      <TelegramText
        text={message.text || (attachment ? "" : "Текст ещё не добавлен")}
        format={message.textFormat}
        interactive
      />
      {Boolean(message.buttons?.length) && (
        <div className="broadcast-preview-buttons">
          {message.buttons!.map((button) =>
            button.action === "url" &&
            isTelegramUrl(button.url?.trim() ?? "") ? (
              <a
                key={button.id}
                href={button.url!.trim()}
                target="_blank"
                rel="noopener noreferrer"
                data-button-style={button.style}
              >
                {button.label}
                <ExternalLink size={14} />
              </a>
            ) : (
              <span
                key={button.id}
                data-button-style={button.style}
                title={
                  button.action === "url"
                    ? "Ссылка не заполнена"
                    : "Переход по сценарию"
                }
              >
                {button.label}
                <ArrowRight size={14} />
              </span>
            ),
          )}
        </div>
      )}
    </div>
  );
}
