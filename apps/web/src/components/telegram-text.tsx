"use client";

import { memo, type ReactNode } from "react";
import {
  parseTelegramText,
  type TelegramTextNode,
  type TextFormat,
} from "@killer-sb/domain/telegram-text";

function render(nodes: TelegramTextNode[], interactive: boolean): ReactNode {
  return nodes.map((node, key) => {
    if (typeof node === "string") return node;
    const children = render(node.children, interactive);
    switch (node.tag) {
      case "b":
      case "strong":
        return <strong key={key}>{children}</strong>;
      case "i":
      case "em":
        return <em key={key}>{children}</em>;
      case "u":
      case "ins":
        return <u key={key}>{children}</u>;
      case "s":
      case "strike":
      case "del":
        return <s key={key}>{children}</s>;
      case "code":
        return <code key={key}>{children}</code>;
      case "pre":
        return (
          <span className="telegram-pre" key={key}>
            {children}
          </span>
        );
      case "blockquote":
        return (
          <span className="telegram-quote" key={key}>
            {children}
          </span>
        );
      case "span":
      case "tg-spoiler":
        return interactive ? (
          <details className="telegram-spoiler" key={key}>
            <summary>Спойлер</summary>
            {children}
          </details>
        ) : (
          <span className="telegram-spoiler-static" key={key}>
            {children}
          </span>
        );
      case "a":
        return interactive ? (
          <a
            key={key}
            href={node.attributes.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {children}
          </a>
        ) : (
          <span className="telegram-inline-link" key={key}>
            {children}
          </span>
        );
      default:
        return <span key={key}>{children}</span>;
    }
  });
}
export const TelegramText = memo(function TelegramText({
  text,
  format,
  interactive = false,
}: {
  text: string;
  format?: TextFormat;
  interactive?: boolean;
}) {
  const content = parseTelegramText(text, format);
  return (
    <span className="telegram-text">{render(content.nodes, interactive)}</span>
  );
});
