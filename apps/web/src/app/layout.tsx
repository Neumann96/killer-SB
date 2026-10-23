import type { Metadata } from "next";
import "@fontsource-variable/manrope";
import "@xyflow/react/dist/style.css";
import "./globals.css";
import "./flowbot.css";
import "./collaboration.css";
import "./readability.css";
import "./block-editor.css";
import "./telegram-buttons.css";
import "./workspace-pages.css";

export const metadata: Metadata = {
  title: "flowbot — конструктор воронок",
  description: "Конструктор воронок и сообщений в Telegram.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
