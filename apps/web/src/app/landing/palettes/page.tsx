import type { Metadata } from "next";
import "@fontsource-variable/inter";
import { PaletteStudio } from "./palette-studio";

export const metadata: Metadata = {
  title: "Цвет Flowbot — пять направлений",
  description:
    "Палитры Flowbot на одном живом макете: заголовки, кнопки, стекло и карточки.",
  robots: { index: false, follow: false },
};

export default function PalettesPage() {
  return <PaletteStudio />;
}
