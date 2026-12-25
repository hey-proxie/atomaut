/**
 * How the board sends the built UI: a file of the build with its headers, the page that says there is no build, and the fetch that heals a missing build (A11-284).
 * The build is looked for in `ui-build.ts`.
 */
import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { fetchMissingUiBuild } from "../../install/tool-copy/tool-install.ts";
import { TOOL_ROOT } from "../../install/paths.ts";
import { doesDeclareUiBuild } from "../../install/update/ui-asset.ts";
import { runningToolVersion } from "../../install/tool-copy/tool-versions.ts";
import { fileHeaders, findBuild, isPage, isReleaseFolder, locate } from "./ui-build.ts";
import { missingBuildPage, updatingPage } from "./pages.ts";
import type { HealBuildOptions, BuildOptions, Scheduler, StopHealing } from "./build-serving.types.ts";

/** The page's content security policy: its own origin's scripts and images, and inline styles and scripts, which the built UI's island bootstrap and its old-address redirect use. */
export const PAGE_CSP = "default-src 'self'; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:";

/**
 * What a request is answered with when no build is found at `root` (A11-284). A release version folder whose release declares a UI build is being updated and the build is on the way, so it shows the
 * page that reloads itself. A release that ships no build will never have one, and a checkout and the main channel never get one from a release: those say it is missing.
 * @param root the folder the running version is in
 */
export const noBuildOf = (root: string = TOOL_ROOT): "updating" | "missing" => (isReleaseFolder(root) && doesDeclareUiBuild(root) ? "updating" : "missing");

/**
 * Fetch the UI build of the release `root` names, when it has none, once per `everyMs` at most and never while an update holds the lock (that update fetches it). It runs after the current request is
 * answered. Each attempt's outcome is a line on stderr (the ui service's log). A folder that is not a release has nothing to fetch, so it gives a function that does nothing.
 * @param root the release folder
 * @param options the timing, the clock, the scheduler, the log and the UI source
 * @param options.everyMs the least time between two attempts
 * @param options.now the clock
 * @param options.later the scheduler of the work that fetches the build
 * @param options.log where each attempt's outcome is written
 * @param options.ui the UI source the build is fetched from
 */
// eslint-disable-next-line unicorn/prefer-options-parameter -- healBuildOf is called as (root, options) by src/install/update/ui-build-fallback.test.ts, which is outside this chunk and would need its calls rewritten
export function healBuildOf(root: string = TOOL_ROOT, options: Readonly<HealBuildOptions> = {}): StopHealing {
  const { everyMs = 60_000, now = Date.now, later = setImmediate as Scheduler, log = (line: string) => process.stderr.write(`${line}\n`), ui } = options;
  if (!isReleaseFolder(root)) return () => undefined;
  let last = -Infinity;
  return () => {
    if (now() - last < everyMs) return;
    last = now();
    later(() => log(`ticket:ui: ${fetchMissingUiBuild(root, ui).line}`));
  };
}

/**
 * A paired request's `GET` or `HEAD` of a path that is not an instance call: a file of the built UI, the page that says there is no build, or a plain 404. Never a stack trace.
 * @param response the response the file or page is sent in
 * @param url the request's address
 * @param options the build's folders, what to answer with when there is none, and the heal of a missing build
 */
export async function sendBuild(response: ServerResponse, url: URL, options: Readonly<BuildOptions>): Promise<void> {
  const root = findBuild(options.candidates);
  if (root === null) {
    if (options.noBuild === "updating") options.heal?.();
    return sendNoBuild(response, options.candidates, options.noBuild);
  }
  return sendFileOf(response, root, url.pathname);
}

/**
 * A file of the built UI at `pathname`, sent from `root`. A file that vanished or cannot be read, or a build that was removed under the request, is not found: nothing of the
 * machine's paths or errors is answered.
 * @param response the response the file is sent in
 * @param root the build's folder
 * @param pathname the request's path
 */
async function sendFileOf(response: ServerResponse, root: string, pathname: string): Promise<void> {
  try {
    await sendLocated(response, locate(root, pathname));
  } catch {
    sendNotFound(response);
  }
}

/**
 * The file that `locate` found, sent with its headers, or not found when there is none.
 * @param response the response the file is sent in
 * @param located the file `locate` found, or null
 */
async function sendLocated(response: ServerResponse, located: ReturnType<typeof locate>): Promise<void> {
  if (located === null) return sendNotFound(response);
  const body = await readFile(located.file);
  const csp = isPage(located.relative) ? { "Content-Security-Policy": PAGE_CSP } : {};
  response.writeHead(200, { ...fileHeaders(located.relative), ...csp, "Content-Length": String(body.length) });
  response.end(body);
}

/**
 * The page for a request that finds no build, sent as a 503 (what A11-211 reads as a restart); the Updating page also asks to be asked again in 5 seconds.
 * @param response the response the page is sent in
 * @param searched the folders the build was looked for in
 * @param kind whether the build is being updated or is missing
 */
function sendNoBuild(response: ServerResponse, searched: readonly string[], kind: "updating" | "missing"): void {
  const isUpdating = kind === "updating";
  response.writeHead(503, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", ...(isUpdating ? { "Retry-After": "5" } : {}) });
  response.end(isUpdating ? updatingPage(runningToolVersion()) : missingBuildPage(searched));
}

function sendNotFound(response: ServerResponse): void {
  response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  response.end("not found");
}

/**
 * Sends a redirect to `location`.
 * @param response the response the redirect is sent in
 * @param location the address the browser is sent to
 */
export function redirect(response: ServerResponse, location: string): void {
  response.writeHead(302, { Location: location, "Cache-Control": "no-store" });
  response.end();
}
