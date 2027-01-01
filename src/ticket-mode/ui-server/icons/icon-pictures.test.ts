import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ICON_FILES } from "./icon-files.ts";
import type { Manifest, ManifestIcon } from "./icon-pictures.types.ts";

const read = (file: string) => readFileSync(new URL(file, import.meta.url));

/**
 * A PNG's width and height, from its header.
 * @param png the file's bytes
 */
const sizeOf = (png: Buffer) => {
  assert.equal(png.subarray(1, 4).toString("latin1"), "PNG");
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
};

/** The colour type of a PNG's header that has no alpha channel. */
const OPAQUE_RGB = 2;

/**
 * A square picture is the size its name says and has no alpha channel.
 * @param file the picture's file
 * @param size the side it should have
 */
function assertSquare(file: string, size: number) {
  const png = read(file);
  assert.deepEqual(sizeOf(png), [size, size], file);
  assert.equal(png[25], OPAQUE_RGB, file);
}

/**
 * The size of the ICO's entry at `index`, whose PNG is that size and has an alpha channel.
 * @param ico the ICO file
 * @param index which directory entry
 */
function entrySize(ico: Buffer, index: number) {
  const at = 6 + 16 * index;
  const start = ico.readUInt32LE(at + 12);
  const png = ico.subarray(start, start + ico.readUInt32LE(at + 8));
  assert.deepEqual(sizeOf(png), [ico[at], ico[at + 1]]);
  assert.notEqual(png[25], OPAQUE_RGB);
  return ico[at];
}

/**
 * A picture the manifest names is a public path, of the size the manifest claims.
 * @param icon the manifest's entry
 */
function assertPublicPicture(icon: ManifestIcon) {
  const { src, sizes } = icon;
  const file = ICON_FILES.get(src);
  assert.ok(file, src);
  assert.equal(sizeOf(read(file)).join("x"), sizes, src);
}

test("HEY-657: each PNG is the size its name says, square and opaque", () => {
  for (const [file, size] of [["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512]] as const) assertSquare(file, size);
});

test("HEY-657: favicon.ico holds a PNG at 16, 32 and 48 pixels, each with an alpha channel for its clear corners", () => {
  const ico = read("favicon.ico");
  assert.deepEqual(Array.from({ length: ico.readUInt16LE(4) }, (_, index) => entrySize(ico, index)), [16, 32, 48]);
});

test("HEY-657: the manifest names atomaut, opens the board in the browser, and names only public pictures of the size it claims", () => {
  const manifest = JSON.parse(read("manifest.webmanifest").toString("utf8")) as Manifest;
  assert.deepEqual([manifest.name, manifest.short_name, manifest.start_url, manifest.display], ["atomaut", "atomaut", "/", "browser"]);
  assert.deepEqual(manifest.icons.map(({ src, purpose }) => `${src} ${purpose}`), ["/icon-192.png any", "/icon-192.png maskable", "/icon-512.png any", "/icon-512.png maskable"]);
  for (const icon of manifest.icons) assertPublicPicture(icon);
});
