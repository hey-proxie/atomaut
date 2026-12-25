/**
 * module: test support. Release downloads, `curl` and `tar` without a program: a server is a folder of files under an address, a tarball is the JSON of the files it holds, and each call takes exactly the
 * arguments the update sends. Anything else THROWS, so a changed argument list fails a test.
 */
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { tarFailure } from "../fixtures/release-server.ts";
import type { ReleaseServer } from "../fixtures/release-server.types.ts";

/** A memory server: its folder, and the paths it was asked for. */
type Served = Readonly<{ root: string; asked: string[] }>;
const servers = new Map<string, Served>();

/**
 * Serve `<root>/<tag>/<file>` at an address of its own, which only {@link memoryCurl} can reach.
 * @param root the directory the server serves
 */
export async function startMemoryReleaseServer(root: string): Promise<ReleaseServer> {
  mkdirSync(root, { recursive: true });
  const url = `http://releases-${servers.size + 1}.invalid`;
  const asked: string[] = [];
  servers.set(url, { root, asked });
  return { url, root, requests: () => [...asked], stop: () => { servers.delete(url); } };
}

/**
 * Put the UI build at `dist` where the server of `root` serves it, with its `.sha256`, as `scripts/ui-asset.ts pack` names and writes them.
 * @param root the directory the server serves
 * @param tag the release tag
 * @param dist the built UI folder
 */
export function publishMemoryUiAsset(root: string, tag: string, dist: string): { tarball: string; checksum: string } {
  const name = `atomaut-ui-${tag}.tar.gz`;
  const tarball = join(root, tag, name);
  const packed = JSON.stringify(filesIn(dist));
  writeInside(tarball, packed);
  writeFileSync(`${tarball}.sha256`, `${createHash("sha256").update(packed).digest("hex")}  ${name}\n`);
  return { tarball, checksum: `${tarball}.sha256` };
}

function writeInside(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Every file under `dir` as `path -> text`, leaving out the folders named in `skipped`. */
export function filesIn(dir: string, skipped: readonly string[] = []): Record<string, string> {
  const paths = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((path) => !path.split("/").some((part) => skipped.includes(part)));
  return Object.fromEntries(paths.filter((path) => statSync(join(dir, path)).isFile()).map((path) => [relative(dir, join(dir, path)), readFileSync(join(dir, path), "utf8")]));
}

/**
 * An `exec` for a `UiSource` that answers `curl` and `tar` here, and throws for any other program.
 * @param file the program asked for
 * @param args its arguments
 */
export function memoryExec(file: string, args: string[]): string {
  if (file === "curl") return memoryCurl(args);
  if (file === "tar") return memoryTar(args);
  throw new Error(`the release stand-in runs curl and tar, not ${file}`);
}

/**
 * `curl -sSL --retry 3 -o <file> -w %{http_code} <url>`: the status it prints, with the body in `<file>`.
 * @param args curl's arguments
 */
export function memoryCurl(args: string[]): string {
  const [, , , , file = "", , , url = ""] = args;
  const sent = ["-sSL", "--retry", "3", "-o", file, "-w", "%{http_code}", url];
  if (args.join("\n") !== sent.join("\n")) throw new Error(`the curl stand-in does not answer: curl ${args.join(" ")}`);
  const found = [...servers].find(([address]) => url.startsWith(`${address}/`));
  if (found === undefined) throw couldNotConnect(url);
  return answer(found[1], { path: url.slice(found[0].length), file });
}

const couldNotConnect = (url: string): Error => Object.assign(new Error("Command failed: curl"), { stderr: `curl: (7) Failed to connect to ${new URL(url).host}: Couldn't connect to server\n` });

function answer({ root, asked }: Served, { path, file }: { path: string; file: string }): string {
  asked.push(path);
  const held = join(root, path);
  if (!statSync(held, { throwIfNoEntry: false })?.isFile()) return "404";
  if (file !== "/dev/null") copyInside(held, file);
  return "200";
}

function copyInside(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

/**
 * `tar -xf <archive> -C <folder>` and `tar -xzf <tarball> -C <folder>`, over the JSON tarballs of the stand-ins.
 * @param args tar's arguments
 */
export function memoryTar(args: string[]): string {
  const [mode, archive = "", into, folder = ""] = args;
  const isExtraction = mode === "-xf" || mode === "-xzf";
  if (!isExtraction || into !== "-C" || args.length !== 4) throw new Error(`the tar stand-in does not answer: tar ${args.join(" ")}`);
  writeTree(folder, packedIn(archive));
  return "";
}

/**
 * Write `files` under `dir`, making their folders.
 * @param dir the folder written into
 * @param files `path -> text`
 */
export function writeTree(dir: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) writeInside(join(dir, path), text);
}

function packedIn(archive: string): Record<string, string> {
  try {
    return JSON.parse(readFileSync(archive, "utf8")) as Record<string, string>;
  } catch {
    throw tarFailure("tar: This does not look like a tar archive\n");
  }
}
