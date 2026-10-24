import type { Metadata } from "next";
import "@fontsource-variable/inter";
import { Landing } from "./landing";

export const metadata: Metadata = {
  title: "flowbot — ваши воронки на автопилоте",
  description:
    "Визуальный конструктор Telegram-воронок и рассылок. Собирайте сценарии, создавайте сообщения и управляйте автоматизацией в одном месте.",
  robots: { index: false, follow: false },
};

export default function LandingPage() {
  return <Landing />;
}
