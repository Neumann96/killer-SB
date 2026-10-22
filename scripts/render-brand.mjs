import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const require = createRequire(
  new URL("../apps/web/package.json", import.meta.url),
);
const sharp = createRequire(require.resolve("next/package.json"))("sharp");
const root = new URL("../", import.meta.url);
const brand = new URL("apps/web/public/brand/", root);
const selectedVariant = "white";

function ico(frames) {
  const directory = Buffer.alloc(6 + 16 * frames.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.length, 4);
  let offset = directory.length;
  for (const [index, { size, bytes }] of frames.entries()) {
    const entry = 6 + index * 16;
    directory[entry] = size;
    directory[entry + 1] = size;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(bytes.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += bytes.length;
  }
  return Buffer.concat([directory, ...frames.map((frame) => frame.bytes)]);
}

for (const variant of ["transparent", "white"]) {
  const source = await readFile(new URL(`flowbot-mark-${variant}.svg`, brand));
  await sharp(source)
    .resize(1024, 1024)
    .png()
    .toFile(fileURLToPath(new URL(`flowbot-mark-${variant}.png`, brand)));
  const icons = new URL(`icons/${variant}/`, brand);
  await mkdir(icons, { recursive: true });
  const frames = [];
  for (const size of [16, 32, 48, 64, 180]) {
    const bytes = await sharp(source).resize(size, size).png().toBuffer();
    await writeFile(new URL(`${size}.png`, icons), bytes);
    if (size <= 64) frames.push({ size, bytes });
  }
  const favicon = ico(frames);
  await writeFile(new URL("favicon.ico", icons), favicon);
  if (variant === selectedVariant) {
    await writeFile(new URL("apps/web/src/app/favicon.ico", root), favicon);
    await writeFile(
      new URL("apps/web/src/app/icon.png", root),
      frames.at(-1).bytes,
    );
    await writeFile(
      new URL("apps/web/src/app/apple-icon.png", root),
      await readFile(new URL("180.png", icons)),
    );
  }
}
console.log(
  `Exported both complete icon sets; active browser variant: ${selectedVariant}.`,
);
