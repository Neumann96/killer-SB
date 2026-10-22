"""Export the existing UI's Manrope f as paths; no font file is served by the mark.

Requires fonttools[woff]==4.67.0. Run from the repository root, then run
`node scripts/render-brand.mjs` for PNGs and browser icons.
"""
from pathlib import Path
from math import tan, radians
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

root = Path(__file__).resolve().parent.parent
source = root / "apps/web/node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2"
# The UI asks for 850; the installed variable face has a maximum weight of 800.
font = instantiateVariableFont(TTFont(source), {"wght": 800}, inplace=False)
glyphs = font.getGlyphSet()
glyph = glyphs[font.getBestCmap()[ord("f")]]
transform = (1, 0, tan(radians(14)), -1, 0, 0)
bounds = BoundsPen(glyphs)
glyph.draw(TransformPen(bounds, transform))
x0, y0, x1, y1 = bounds.bounds
scale = 96 / (y1 - y0)
width = (x1 - x0) * scale
dot = 16.8
left = (128 - (width + 3 + dot)) / 2
pen = SVGPathPen(glyphs)
glyph.draw(TransformPen(pen, (
    scale, 0, transform[2] * scale, -scale,
    left - x0 * scale, 16 - y0 * scale,
)))
shape = (f'<path fill="#222228" d="{pen.getCommands()}"/>'
         f'<circle fill="#df4081" cx="{left + width + 3 + dot / 2:.4f}" '
         f'cy="{112 - 4 - dot / 2:.4f}" r="{dot / 2:.4f}"/>')
out = root / "apps/web/public/brand"
out.mkdir(parents=True, exist_ok=True)
for variant in ("transparent", "white"):
    background = '<rect width="128" height="128" rx="36" fill="#fff"/>' if variant == "white" else ""
    (out / f"flowbot-mark-{variant}.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 128 128">'
        '<title>flowbot</title>' + background + shape + '</svg>\n', encoding="utf-8")
print("Exported the existing Manrope f and rose dot as two outlined SVG sources.")
