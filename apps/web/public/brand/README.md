# flowbot mark

Two requested PNG exports, both 1024×1024:

- `flowbot-mark-transparent.png` — RGBA with a transparent background.
- `flowbot-mark-white.png` — a white rounded square with transparent outer corners (288px radius at 1024×1024).

The outlined SVG files are the matching sources. The mark uses the existing UI's Manrope f (installed @fontsource-variable/manrope 5.3.0, maximum weight 800, synthetic 14° italic), graphite #222228 and rose #df4081. The animated sidebar is unchanged.

For the first tab-icon trial, the agent selected the white variant so the dark f is visible on dark browser tabs. This background choice is provisional. `src/app/favicon.ico` contains 16/32/48/64px frames, `icon.png` is 64px and `apple-icon.png` is 180px. Next.js adds the metadata links using its file conventions; the release script already copies public assets.

Regenerate PNGs and icons from committed SVG sources:

```sh
node scripts/render-brand.mjs
```

Only when changing the glyph outline, install `fonttools[woff]==4.67.0` in a temporary Python environment and run `python scripts/export-brand-outline.py` first. No font-tools dependency is needed at runtime or in CI. Source font notice: `docs/licenses/Manrope-OFL.txt`.
