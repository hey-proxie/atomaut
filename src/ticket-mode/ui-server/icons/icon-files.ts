/**
 * The board's icons (HEY-657): the only files the page's service sends to a browser that has not paired. They are files of this folder and not of the build, so they answer with
 * no build and with an older release's (the pairing page, the Updating page and the missing-build page all name them).
 */
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";

import { fileHeaders } from "../ui-build.ts";

/**
 * Each public path and the file of this folder it is answered with. A request's path is only looked up here: never joined to a folder, decoded or matched by a prefix or an
 * extension, so no later file becomes public by its name.
 */
export const ICON_FILES: ReadonlyMap<string, string> = new Map([
  ["/favicon.ico", "favicon.ico"],
  ["/favicon.svg", "favicon.svg"],
  ["/apple-touch-icon.png", "apple-touch-icon.png"],
  ["/icon-192.png", "icon-192.png"],
  ["/icon-512.png", "icon-512.png"],
  ["/manifest.webmanifest", "manifest.webmanifest"],
]);

/**
 * Whether a request reads one of the icons.
 * @param method the request's method
 * @param path the request's path
 */
export const isIconRead = (method: IncomingMessage["method"], path: string): boolean => (method === "GET" || method === "HEAD") && ICON_FILES.has(path);

/**
 * Sends the icon at `path`, or a plain 404 when its file cannot be read.
 * @param response the response the file is sent in
 * @param path a path of `ICON_FILES`
 */
export async function sendIcon(response: ServerResponse, path: string): Promise<void> {
  const file = ICON_FILES.get(path) ?? "";
  try {
    await sendFile(response, file);
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    response.end("not found");
  }
}

/**
 * Sends a file of this folder with its headers.
 * @param response the response the file is sent in
 * @param file the file's name
 */
async function sendFile(response: ServerResponse, file: string): Promise<void> {
  const body = await readFile(fileURLToPath(new URL(file, import.meta.url)));
  response.writeHead(200, { ...fileHeaders(file), "Content-Length": String(body.length) });
  response.end(body);
}
