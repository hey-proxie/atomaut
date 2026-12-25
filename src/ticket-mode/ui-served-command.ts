#!/usr/bin/env node
// @ts-check
/**
 * `atomaut ticket:ui-served [--json]`: say which UI build the board of this tool folder serves at `/` (HEY-17).
 *
 * A run cannot look at the board's pages: every request with no key and no paired cookie gets the pairing page, before the build or the `/next` redirect is reached, and the key is the person's. So a check about
 * which UI the board serves is answered from the files the board serves from, with the functions the server asks (`servedCandidates` and `findBuild` for the build, `noBuildOf` for what is shown with none,
 * `movedFromNext` for the redirect), so the answer cannot drift from what the server does. It reads files only: it calls no route, opens no socket, does not fetch a missing build, and reads neither the board's
 * key nor its browser sessions. Exit 0 with the build; exit 1 when no build was found (the answer is still printed); exit 2 for wrong arguments.
 */
import { readFileSync, realpathSync } from "node:fs";
import { dirname, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { TOOL_ROOT } from "../install/paths.ts";
import { toolVersionAt, versionNameOf } from "../install/tool-copy/tool-versions.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { findBuild, locate, movedFromNext, servedCandidates } from "./ui-server/ui-build.ts";
import { noBuildOf } from "./ui-server.ts";
import type { Landing, ServedBuild, UiServed, UiServedRender, UiServedResult } from "./ui-served-command.types.ts";

const USAGE = "usage: atomaut ticket:ui-served [--json]";

/** Run the command on its arguments `argv`, for the tool folder `root`. A page of the build that cannot be read is said to be that (exit 1, on stderr): it is never reported as a page with no title. */
export function main(argv: readonly string[], root: string = TOOL_ROOT): UiServedResult {
  return argv.some((argument) => argument !== "--json") ? { code: 2, out: USAGE, refused: true } : answer(argv.includes("--json") ? JSON.stringify : asText, root);
}

/** The answer for the tool folder `root`, printed with `render`, or the page of its build that could not be read. */
function answer(render: UiServedRender, root: string): UiServedResult {
  try {
    const served = uiServedOf(root);
    return { code: served.build === null ? 1 : 0, out: render(served) };
  } catch (error) {
    return { code: 1, out: `ticket:ui-served: ${(error as Error).message}`, refused: true };
  }
}

/** Which UI the board serves at `/` for the tool folder `root`, read from its files. It writes nothing and fetches nothing, and throws when a page of the build it serves cannot be read. */
export function uiServedOf(root: string): UiServed {
  const looked = servedCandidates(root);
  const directory = findBuild(looked);
  return {
    version: toolVersionAt(root),
    root,
    build: directory === null ? null : { dir: directory, version: versionNameOf(dirname(directory)), own: directory.startsWith(root + sep), ...pagesOf(directory) },
    noBuild: directory === null ? noBuildOf(root) : null,
    looked,
    next: movedFromNext("/next", "") ?? "/",
  };
}

/**
 * The root page's title and landing page of the build in `directory`, each read as the board's own lookup (`locate`) finds it, so a link out of the build is not followed.
 * @param directory the build's folder
 */
function pagesOf(directory: string): Pick<ServedBuild, "title" | "landing"> {
  const root = pageText(directory, "/");
  const path = root === null ? null : redirectOf(root);
  return { title: root === null ? null : titleOf(root), landing: path === null ? null : { path, title: titleOf(pageText(directory, path) ?? "") } };
}

/**
 * The text of the page the build in `directory` answers `path` with, or null when it answers none. A page it answers with but that cannot be read throws, naming the file.
 * @param directory the build's folder
 * @param path the page's path on the board
 */
function pageText(directory: string, path: string): string | null {
  const found = locate(directory, path);
  return found === null ? null : readFileSync(found.file, "utf8");
}

/** The `<title>` of the page `html`, or null when it has none. The title is what says the build is Atomaut. PURE. */
const titleOf = (html: string): string | null => /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1].trim() ?? null;

/** The path on this board that the page `html` sends the browser to (its refresh `<meta>`, without a query or fragment), or null for a page that sends it nowhere or off this board. PURE. */
function redirectOf(html: string): string | null {
  const target = /http-equiv=["']refresh["'][^>]*url=([^"'>\s?#]+)/i.exec(html)?.[1] ?? null;
  return target !== null && /^\/(?![/\\])/.test(target) ? target : null;
}

/** `served` as the lines a person or a run reads. PURE. */
function asText(served: UiServed): string {
  const head = `atomaut ${served.version ?? "(unknown version)"} at ${served.root}`;
  const redirect = `/next leads to ${served.next}`;
  return [head, ...(served.build === null ? withoutBuildLines(served) : buildLines(served.build)), redirect].join("\n");
}

/** The lines that say no build was found in what `served` looked in, and which page the board shows instead. PURE. */
function withoutBuildLines(served: UiServed): string[] {
  const shown = served.noBuild === "updating" ? "Updating page (503) until the build arrives" : "missing-build page (503)";
  return [`no build was found in: ${served.looked.join(", ")}`, `/ shows the board's ${shown}`];
}

/** The lines that say which `build` is served, whose it is, and what its root page and landing page are titled. PURE. */
function buildLines(build: ServedBuild): string[] {
  const whose = build.version === null ? "a checkout's own build" : `${build.version}, ${build.own ? "this version's own" : "an older release's: this version has none"}`;
  return [`/ serves the build in ${build.dir} (${whose})`, rootLine(build), ...(build.landing === null ? [] : [landingLine(build.landing)])];
}

/** What the root page of `build` is titled, and where it sends the browser. */
const rootLine = (build: ServedBuild): string => (build.title === null ? "its root page has no title" : `its root page is titled "${build.title}"`) + (build.landing === null ? "" : ` and sends the browser to ${build.landing.path}`);

/** What the `landing` page of the build is titled. */
const landingLine = (landing: Landing): string => (landing.title === null ? `${landing.path} has no title` : `${landing.path} is titled "${landing.title}"`);

/** Print the command's `result`, and set its exit code. */
function print(result: UiServedResult): void {
  (result.refused ? process.stderr : process.stdout).write(`${result.out}\n`);
  process.exitCode = result.code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  refuseUnknownFlags(["--json"], { entry: import.meta.url, command: "atomaut ticket:ui-served" });
  print(main(process.argv.slice(2)));
}
