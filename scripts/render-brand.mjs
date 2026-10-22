import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const require = createRequire(
  new URL("../apps/web/package.json", import.meta.url),
);
const sharp = createRequire(require.resolve("next/package.json"))("sharp");
const root = new URL("../", import.meta.url);
const brand = new URL("apps/web/public/brand/", root);
for (const variant of ["transparent", "white"]) {
  await sharp(await readFile(new URL(`flowbot-mark-${variant}.svg`, brand)))
    .resize(1024, 1024)
    .png()
    .toFile(fileURLToPath(new URL(`flowbot-mark-${variant}.png`, brand)));
}
const white = await readFile(new URL("flowbot-mark-white.svg", brand));
const transparent = await readFile(
  new URL("flowbot-mark-transparent.svg", brand),
);
const icons = [];
for (const size of [16, 32, 48, 64]) {
  icons.push({
    size,
    bytes: await sharp(transparent).resize(size, size).png().toBuffer(),
  });
}
// ICO directory with PNG frames, supported by current browsers.
const directory = Buffer.alloc(6 + 16 * icons.length);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(icons.length, 4);
let offset = directory.length;
for (const [index, { size, bytes }] of icons.entries()) {
  const entry = 6 + index * 16;
  directory[entry] = size;
  directory[entry + 1] = size;
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(bytes.length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += bytes.length;
}
await writeFile(
  new URL("apps/web/src/app/favicon.ico", root),
  Buffer.concat([directory, ...icons.map((icon) => icon.bytes)]),
);
await sharp(transparent)
  .resize(64, 64)
  .png()
  .toFile(fileURLToPath(new URL("apps/web/src/app/icon.png", root)));
await sharp(white)
  .resize(180, 180)
  .png()
  .toFile(fileURLToPath(new URL("apps/web/src/app/apple-icon.png", root)));
console.log(
  "Exported 1024px PNG variants, transparent tab icons and white Apple icon.",
);
