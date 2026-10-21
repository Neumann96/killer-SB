import type { Metadata } from "next";
import "@fontsource-variable/manrope";
import "@xyflow/react/dist/style.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Конструктор · killer-SB",
  description: "Локальный прототип редактора Telegram-воронок.",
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
