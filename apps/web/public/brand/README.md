# flowbot mark

On the landing page, the founder selected the platform's full italic `flowbot` wordmark with the rose point, without a separate f icon (D073, 2026-10-24). It reuses the existing `flowbot-symbol` / `brand-point` rules: Manrope Variable, weight 850, italic, tracking -1.4px, graphite #222228 and rose #df4081. Its landing header scale is 22px, giving a roughly 19px-high mark in the compact bar; earlier upright Inter variants are superseded. The sidebar mark, active white favicon, and all SVG/PNG alternatives below remain preserved.

Two requested PNG exports, both 1024×1024:

- `flowbot-mark-transparent.png` — RGBA with a transparent background.
- `flowbot-mark-white.png` — a white rounded square with transparent outer corners (288px radius at 1024×1024).

The outlined SVG files are the matching sources. The mark uses the existing UI's Manrope f (installed @fontsource-variable/manrope 5.3.0, maximum weight 800, synthetic 14° italic), graphite #222228 and rose #df4081. The animated sidebar is unchanged.

The founder selected the rounded white variant after comparing it with the transparent tab icon. `src/app/favicon.ico` contains white 16/32/48/64px frames; `icon.png` is white 64px and `apple-icon.png` is white 180px. Next.js adds the metadata links using its file conventions; the release script already copies public assets.

All product graphic sources and exports belong in Git, including inactive variants. Complete icon sets are preserved in `icons/white/` and `icons/transparent/`: 16/32/48/64/180px PNGs and a multi-size `favicon.ico` for each. The two SVG masters, 1024px PNGs and generation scripts are retained as well. Changing the active icon must not remove the other variant. `selectedVariant` in the renderer controls which set is copied into the Next.js app.

Regenerate PNGs and icons from committed SVG sources:

```sh
node scripts/render-brand.mjs
```

Only when changing the glyph outline, install `fonttools[woff]==4.67.0` in a temporary Python environment and run `python scripts/export-brand-outline.py` first. No font-tools dependency is needed at runtime or in CI. Source font notice: `docs/licenses/Manrope-OFL.txt`.
