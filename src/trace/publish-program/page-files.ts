/**
 * The files of the published directory: a page is staged beside them, moved into place, and retired when it is no longer drawn.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { PlacePagesInput, TextWrite } from "./page-files.types.ts";

export const MAP_PAGE = "map.html";
const ROW_PAGE = /^row-(\d+)\.html$/;

/**
 * A page that is on disk and not empty: a renderer that exits 0 having written nothing is the empty directory this module exists to refuse.
 *
 * @param path the page's path
 */
export const written = (path: string) => existsSync(path) && statSync(path).size > 0;

export function stagingIn(out: string) {
  mkdirSync(out, { recursive: true });
  return mkdtempSync(join(out, ".staging-"));
}

export function placePages({ staging, out, pages }: PlacePagesInput) {
  for (const { file, held } of pages) if (!held) renameSync(join(staging, file), join(out, file));
  retire(out, pages.map(({ file }) => file));
}

export function writeThenPlace({ staging, out, file, text }: TextWrite) {
  const staged = join(staging, file);
  writeFileSync(staged, text);
  renameSync(staged, join(out, file));
}

/**
 * Row pages in `out` that this publication no longer draws, so the directory does not grow without bound.
 *
 * @param out the directory the pages are in
 * @param keep the names of the pages this publication draws
 */
function retire(out: string, keep: string[]) {
  for (const name of readdirSync(out)) if (ROW_PAGE.test(name) && !keep.includes(name)) rmSync(join(out, name));
}
