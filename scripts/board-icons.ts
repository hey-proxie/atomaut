/**
 * Draws the board's icon pictures (HEY-657) from `favicon.svg`, in headless Chromium: `node scripts/board-icons.ts`. The output is committed, and CI does not run this.
 */
import { readFileSync, writeFileSync } from "node:fs";

import { chromium } from "playwright-core";

const ICONS = new URL("../src/ticket-mode/ui-server/icons/", import.meta.url);
/** The sizes `favicon.ico` holds, each as a PNG entry. */
const ICO_SIZES = [16, 32, 48];
/** The square, opaque pictures: iOS and Android cut their own corners. */
const SQUARES: ReadonlyArray<readonly [string, number]> = [["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512]];
const ICO_HEADER_BYTES = 6;
const ICO_ENTRY_BYTES = 16;

/**
 * The artwork with its tile filling the square, and the A and its dot at 80% about the centre, inside the circle Android may crop to.
 * @param svg the text of `favicon.svg`
 */
const squared = (svg: string): string => svg.replace(' rx="7"', "").replace("<path", '<g transform="translate(16 16) scale(.8) translate(-16 -16)"><path').replace("</svg>", "</g></svg>");

const browser = await chromium.launch();

/**
 * The PNG of `svg` at `size` pixels square, clear wherever the artwork draws nothing.
 * @param svg the artwork
 * @param size the picture's width and height
 */
async function drawn(svg: string, size: number): Promise<Buffer> {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body { margin: 0 } svg { display: block; width: ${size}px; height: ${size}px }</style>${svg}`);
  const picture = await page.screenshot({ omitBackground: true });
  await page.close();
  return picture;
}

/**
 * An ICO file of PNG entries: its header, one directory entry for each picture, then the pictures.
 * @param pictures each picture's size and PNG
 */
function ico(pictures: ReadonlyArray<readonly [number, Buffer]>): Buffer {
  const header = Buffer.alloc(ICO_HEADER_BYTES);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pictures.length, 4);
  let offset = ICO_HEADER_BYTES + ICO_ENTRY_BYTES * pictures.length;
  const entries = pictures.map(([size, png]) => {
    offset += png.length;
    return icoEntry(size, png.length, offset - png.length);
  });
  return Buffer.concat([header, ...entries, ...pictures.map(([, png]) => png)]);
}

const svg = readFileSync(new URL("favicon.svg", ICONS), "utf8");
/**
 * An ICO directory entry: a picture's size, and where its PNG is in the file.
 * @param size the picture's width and height
 * @param length how many bytes its PNG is
 * @param offset where its PNG starts
 */
function icoEntry(size: number, length: number, offset: number): Buffer {
  const entry = Buffer.alloc(ICO_ENTRY_BYTES);
  entry.writeUInt8(size, 0);
  entry.writeUInt8(size, 1);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(length, 8);
  entry.writeUInt32LE(offset, 12);
  return entry;
}

const rounded: Array<readonly [number, Buffer]> = [];
for (const size of ICO_SIZES) rounded.push([size, await drawn(svg, size)]);
writeFileSync(new URL("favicon.ico", ICONS), ico(rounded));
for (const [name, size] of SQUARES) writeFileSync(new URL(name, ICONS), await drawn(squared(svg), size));
await browser.close();
