/**
 * module: test support. Release downloads, `curl` and `tar` without a program: a server is a folder of files under an address, a tarball is the JSON of the files it holds, and each call takes exactly the
 * arguments the update sends. Anything else THROWS, so a changed argument list fails a test.
 */
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { tarFailure } from "../fixtures/release-server.ts";
import type { ReleaseServer } from "../fixtures/release-server.types.ts";
import type { PublishedUiAsset, Served, ServedRequest } from "./release-server-memory.types.ts";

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
 * Put the UI build at `distribution` where the server of `root` serves it, with its `.sha256`, as `scripts/ui-asset.ts pack` names and writes them.
 * @param root the directory the server serves
 * @param tag the release tag
 * @param distribution the built UI folder
 */
export function publishMemoryUiAsset(root: string, tag: string, distribution: string): PublishedUiAsset {
  const name = `atomaut-ui-${tag}.tar.gz`;
  const tarball = join(root, tag, name);
  const packed = JSON.stringify(filesIn(distribution));
  writeInside(tarball, packed);
  writeFileSync(`${tarball}.sha256`, `${createHash("sha256").update(packed).digest("hex")}  ${name}\n`);
  return { tarball, checksum: `${tarball}.sha256` };
}

function writeInside(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Every file under `directory` as `path -> text`, leaving out the folders named in `skipped`. */
export function filesIn(directory: string, skipped: readonly string[] = []): Record<string, string> {
  const paths = readdirSync(directory, { recursive: true, encoding: "utf8" }).filter((path) => path.split("/").every((part) => !skipped.includes(part)));
  return Object.fromEntries(paths.filter((path) => statSync(join(directory, path)).isFile()).map((path) => [relative(directory, join(directory, path)), readFileSync(join(directory, path), "utf8")]));
}

/**
 * An `exec` for a `UiSource` that answers `curl` and `tar` here, and throws for any other program.
 * @param file the program asked for
 * @param commandArguments its arguments
 */
export function memoryExec(file: string, commandArguments: string[]): string {
  if (file === "curl") return memoryCurl(commandArguments);
  if (file === "tar") return memoryTar(commandArguments);
  throw new Error(`the release stand-in runs curl and tar, not ${file}`);
}

/**
 * `curl -sSL --retry 3 -o <file> -w %{http_code} <url>`: the status it prints, with the body in `<file>`.
 * @param commandArguments curl's arguments
 */
export function memoryCurl(commandArguments: string[]): string {
  const file = commandArguments[4] ?? "";
  const url = commandArguments[7] ?? "";
  const sent = ["-sSL", "--retry", "3", "-o", file, "-w", "%{http_code}", url];
  if (commandArguments.join("\n") !== sent.join("\n")) throw new Error(`the curl stand-in does not answer: curl ${commandArguments.join(" ")}`);
  const found = [...servers].find(([address]) => url.startsWith(`${address}/`));
  if (found === undefined) throw couldNotConnect(url);
  return answer(found[1], { path: url.slice(found[0].length), file });
}

const couldNotConnect = (url: string): Error => Object.assign(new Error("Command failed: curl"), { stderr: `curl: (7) Failed to connect to ${new URL(url).host}: Couldn't connect to server\n` });

function answer({ root, asked }: Served, { path, file }: ServedRequest): string {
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
 * @param commandArguments tar's arguments
 */
export function memoryTar(commandArguments: string[]): string {
  const [mode, archive = "", into, folder = ""] = commandArguments;
  const isExtraction = mode === "-xf" || mode === "-xzf";
  if (!isExtraction || into !== "-C" || commandArguments.length !== 4) throw new Error(`the tar stand-in does not answer: tar ${commandArguments.join(" ")}`);
  writeTree(folder, packedIn(archive));
  return "";
}

/**
 * Write `files` under `directory`, making their folders.
 * @param directory the folder written into
 * @param files `path -> text`
 */
export function writeTree(directory: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) writeInside(join(directory, path), text);
}

function packedIn(archive: string): Record<string, string> {
  try {
    return JSON.parse(readFileSync(archive, "utf8")) as Record<string, string>;
  } catch {
    throw tarFailure("tar: This does not look like a tar archive\n");
  }
}
