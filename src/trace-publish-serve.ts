/**
 * It reads the directory and writes nothing.
 */
import { createReadStream, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, sep } from "node:path";
import { pipeline } from "node:stream";
import { pathToFileURL } from "node:url";
import { defaultOut } from "./trace/publish.ts";
import type { TracePagesHandler, TracePagesOptions } from "./trace-publish-serve.types.ts";

export const LOOPBACK = "127.0.0.1";
/** The port the tailnet mount proxies to. Not 8787 (the event receiver) nor 4318 (the OTel receiver). */
export const TRACE_PAGES_PORT = 8788;
const CONTENT_TYPES: Readonly<Record<string, string>> = { ".html": "text/html; charset=utf-8", ".json": "application/json; charset=utf-8" };
const OCTET_STREAM = "application/octet-stream";

async function main(): Promise<void> {
  const root = defaultOut();
  try {
    const server = await serveTracePages({ root, port: TRACE_PAGES_PORT });
    process.stdout.write(listeningLine(root, server));
  } catch (error) {
    process.stderr.write(`trace-publish-serve: ${Error.isError(error) ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

function listeningLine(root: string, server: Server): string {
  const address = server.address();
  return `trace-publish-serve: serving ${root} on http://${LOOPBACK}:${typeof address === "object" && address !== null ? address.port : TRACE_PAGES_PORT}\n`;
}

/**
 * Listens on loopback at `port` (0 for an ephemeral one, which the tests use) and resolves once the port is taken.
 * It is a proxy mount, because tailscaled refuses a non-root serve-config change while the config holds a file-path handler, and a proxy handler is not one.
 * It listens on loopback only, with no flag to change that, and starts even before the directory exists so the mount is up before the first publication.
 * @param options the directory to serve and the port to listen on
 * @param options.root the directory the pages are read from
 * @param options.port the port to listen on, 0 for an ephemeral one
 */
export function serveTracePages({ root, port }: TracePagesOptions): Promise<Server> {
  const server = createServer(tracePagesHandler(root));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, LOOPBACK, () => resolve(server));
  });
}

/**
 * The request handler for `root`: GET and HEAD of one file, and nothing else.
 * A file removed between the check and the read ends only this response: `pipeline` destroys it rather than letting the error reach the process.
 * @param root the directory the files are served from
 */
export function tracePagesHandler(root: string): TracePagesHandler {
  return (request, response) => answerRequest(root, request, response);
}

function answerRequest(root: string, request: IncomingMessage, response: ServerResponse): void {
  const method = request.method ?? "";
  if (method !== "GET" && method !== "HEAD") return endWith(response, 405, { allow: "GET, HEAD", connection: "close" });
  const file = fileFor(root, request.url);
  if (file === null) return endWith(response, 404, { connection: "close" });
  sendFile(response, method, file);
}

function endWith(response: ServerResponse, status: number, headers: Record<string, string>): void {
  response.writeHead(status, headers).end();
}

function sendFile(response: ServerResponse, method: string, file: string): void {
  response.writeHead(200, { "content-type": CONTENT_TYPES[extname(file)] ?? OCTET_STREAM, "content-length": statSync(file).size, "x-content-type-options": "nosniff", "cache-control": "no-cache" });
  if (method === "HEAD") {
    response.end();
    return;
  }
  pipeline(createReadStream(file), response, (error) => { if (error) response.destroy(); });
}

/**
 * The real path of the file a request names under `root`, or `null` when the server does not answer it. Any failure to resolve is `null`, never a thrown error.
 * It never lists a directory. Containment is checked on real paths, so a symlink that points outside the directory is refused like a `..`.
 * @param root the directory the files are served from
 * @param url the request's URL as received, `undefined` when it has none
 */
export function fileFor(root: string, url: string | undefined): string | null {
  try {
    return realFileUnder(root, url);
  } catch {
    return null;
  }
}

function realFileUnder(root: string, url = "/"): string | null {
  const { pathname } = new URL(url, "http://localhost");
  const decoded = decodeURIComponent(pathname);
  const isRefused = decoded.includes("\0") || (decoded !== "/" && decoded.endsWith("/"));
  if (isRefused) return null;
  const realRoot = realpathSync(root);
  const real = realpathSync(join(realRoot, decoded === "/" ? "index.html" : decoded));
  if (!real.startsWith(realRoot + sep) || !statSync(real).isFile()) return null;
  return real;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
