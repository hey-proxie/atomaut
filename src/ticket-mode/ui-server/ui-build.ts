// @ts-check
import { readdirSync, realpathSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { dirname, extname, join, posix, resolve, sep } from "node:path";

import { TOOL_ROOT } from "../../install/paths.ts";
import { versionNameOf } from "../../install/tool-copy/tool-versions.ts";
import { compareReleaseTags, isReleaseTag } from "../../lib/versions/release-tag.ts";
import type { Located, ServedFileParts } from "./ui-build.types.ts";

/** The folder beside the running version that a release's build is unpacked into. A11-191's install, auto-update and doctor import the name from here. */
export const UI_BUILD_DIR = "ui-build";

/** Where the build's own output lands in a checkout, relative to its root. */
const DEV_BUILD_DIR = join("ui", "dist");

/** The folder Astro writes content-hashed files into: the only files that never change under their name. */
const HASHED_DIR = "_astro";

/** Whether `root` is a release version folder (`versions/<tag>`), which a release gives its build, and not a checkout or a `main-<sha>` folder, which no release does. */
export const isReleaseFolder = (root: string): boolean => releaseFolderOf(root) !== null;

/** The release tag of the version folder `root` is, or null for a checkout, a `main-<sha>` folder and any other folder. */
function releaseFolderOf(root: string): string | null {
  const name = versionNameOf(root);
  return name !== null && isReleaseTag(name) ? name : null;
}

/**
 * The directories the board SERVES the build from (A11-284). A release version folder is not a checkout, so it looks in its own `ui-build/` and then in the `ui-build/` of each older release folder
 * beside it, newest first: a version that has no build of its own shows the previous build, whose page says Updating and then Back (A11-217). It never looks in `ui/dist/`. A checkout and a
 * `main-<sha>` folder keep {@link buildCandidates}.
 * @param root the version folder or checkout the board runs from
 */
export function servedCandidates(root: string = TOOL_ROOT): readonly string[] {
  const tag = releaseFolderOf(root);
  if (tag === null) return buildCandidates(root);
  return [join(root, UI_BUILD_DIR), ...olderReleases(root, tag).map((older) => join(dirname(root), older, UI_BUILD_DIR))];
}

/** The release folders beside `root` that are older than `tag`, newest first. A folder that cannot be listed has none. */
function olderReleases(root: string, tag: string): string[] {
  try {
    return readdirSync(dirname(root)).filter((name) => isReleaseTag(name) && compareReleaseTags(name, tag) < 0).toSorted((a, b) => compareReleaseTags(b, a));
  } catch {
    return [];
  }
}

/**
 * The directories the build is looked for in, first to last. `doctor` reads the running version's own build from this list.
 * @param root the version folder or checkout the build belongs to
 */
export function buildCandidates(root: string = TOOL_ROOT): readonly string[] {
  return [join(root, UI_BUILD_DIR), join(root, DEV_BUILD_DIR)];
}

const isWithin = (root: string, path: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);

/**
 * The first of `candidates` that holds `index.html`, or null: the build to serve. The lookup is cheap and the caller makes it on each request, so a build made while `ticket:ui` runs is served without a restart.
 * @param candidates the directories to look in, first to last
 */
export function findBuild(candidates: readonly string[]): string | null {
  return candidates.find((directory) => realFile(join(directory, "index.html")) !== null) ?? null;
}

/** The path of `file`'s real file, or null when it is not a file (or cannot be read: a missing file and a refused one are the same to a visitor). */
function realFile(file: string): string | null {
  try {
    return statSync(file).isFile() ? realpathSync(file) : null;
  } catch {
    return null;
  }
}

/**
 * The file in the build at `root` that answers `path`, the request's path (empty, or starting with `/`; `/` is the root page). In order: the exact file, the directory's
 * `index.html`, `<path>.html`, then, for a path that is not an asset, the nearest page above it. Null is a 404. PURE over the files it reads. A path that leaves the build is never served:
 * it is decoded and normalised, and a result outside the build's root, or whose real path (after symlinks) is, is not found.
 */
export function locate(root: string, path: string): Located | null {
  const text = decoded(path);
  if (text === null) return null;
  const realRoot = realpathSync(root);
  const asked = text.replace(/^\/+/, "");
  const target = resolve(realRoot, asked);
  if (!isWithin(realRoot, target)) return null;
  const inBuild = posix.normalize(asked === "" ? "." : asked).replace(/\/$/, "");
  const found = firstServedFile({ realRoot, target, asked, inBuild });
  if (found !== null) return found;
  return isAssetPath(asked) ? null : nearestPage(realRoot, inBuild);
}

/**
 * The first of the exact file, the directory's `index.html` and `<path>.html` that is a file inside the build.
 * @param paths the build's real root, the target inside it, the request's path, and the path in the build
 * @param paths.realRoot the build's root, after symlinks
 * @param paths.target the request's path resolved under the root
 * @param paths.asked the request's path without its leading slashes
 * @param paths.inBuild the request's path in the build, normalised
 */
function firstServedFile({ realRoot, target, asked, inBuild }: ServedFileParts): Located | null {
  const served = (file: string | null, relative: string): Located | null => (file !== null && isWithin(realRoot, file) ? { file, relative } : null);
  return served(realFile(target), inBuild)
    ?? served(realFile(join(target, "index.html")), posix.join(inBuild, "index.html"))
    ?? (asked === "" ? null : served(realFile(`${target}.html`), `${inBuild}.html`));
}

/**
 * Whether a path in the build names an asset and not a route: it has a file extension, or is under `_astro/`. A missing asset is a 404, and an unpaired call for one is a 401. PURE.
 * @param path the request's path, from the build's root
 */
export function isAssetPath(path: string): boolean {
  return extname(path) !== "" || path.replace(/^\/+/, "").split("/", 1)[0] === HASHED_DIR;
}

/**
 * The page that answers a client-side route: the `index.html` of the nearest directory above `relative` that has one, up to the build's own.
 * Astro's static output writes each route as `<route>/index.html`, so `/settings/plugins/x` takes `settings/index.html` when that exists and the root page when not.
 * @param root the build's root folder
 * @param relative the request's path in the build
 */
function nearestPage(root: string, relative: string): Located | null {
  for (let directory = posix.dirname(relative); ; directory = posix.dirname(directory)) {
    const page = pageIn(root, directory);
    if (page !== null || directory === ".") return page;
  }
}

/**
 * The `index.html` of the directory `directory` in the build, when it is a file inside the build.
 * @param root the build's root folder
 * @param directory the directory, from the build's root
 */
function pageIn(root: string, directory: string): Located | null {
  const file = realFile(join(root, directory, "index.html"));
  return file !== null && isWithin(root, file) ? { file, relative: posix.join(directory, "index.html") } : null;
}

/** `text` percent-decoded, or null when it is not valid or holds a NUL byte, which no file name does. */
function decoded(text: string): string | null {
  try {
    const value = decodeURIComponent(text);
    return value.includes("\0") ? null : value;
  } catch {
    return null;
  }
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".map": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".webp": "image/webp",
  ".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
};

/**
 * Whether a file of the build is a page.
 * @param relative the file's path in the build
 */
export const isPage = (relative: string): boolean => extname(relative) === ".html";

/**
 * The headers a file of the build is sent with. A page is `no-cache`: it names the hashed files a build holds, so a browser asks again each time. A hashed file under `_astro/` is
 * cached for a year and never revalidated, because its name changes when its content does. Any other file keeps its name across builds, so it is `no-cache` too. PURE.
 * @param relative the file's path in the build
 */
export function fileHeaders(relative: string): Record<string, string> {
  const isHashed = relative.startsWith(`${HASHED_DIR}/`) && !isPage(relative);
  return {
    "Content-Type": CONTENT_TYPES[extname(relative).toLowerCase()] ?? "application/octet-stream",
    "Cache-Control": isHashed ? "public, max-age=31536000, immutable" : "no-cache",
    "X-Content-Type-Options": "nosniff",
  };
}

/**
 * The plain 404 of a file that is not there: nothing of the machine's paths or errors is in it.
 * @param response the response it is sent in
 */
export function sendNotFound(response: ServerResponse): void {
  response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  response.end("not found");
}

/** Whether `path`, a request's pathname, is `/next` or under it: where the build was served until A11-202 moved it to `/`. */
const isNextPath = (path: string): boolean => path === "/next" || path.startsWith("/next/");

/**
 * Where an address from the days of `/next` goes now (A11-202): the same address without `/next`, with its query, or null for a path that is not under `/next`. The part after `/next` loses
 * every leading `/` and `\`, so `/next//host` goes to `/host` and never to the protocol-relative `//host`, which would leave this origin. PURE.
 * @param path the request's pathname
 * @param search the request's query, with its `?`, or empty
 */
export function movedFromNext(path: string, search: string): string | null {
  return isNextPath(path) ? `/${path.slice("/next".length).replace(/^[/\\]+/, "")}${search}` : null;
}
