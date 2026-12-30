/** The pinned release of Vector: downloaded, checked against its SHA-256 and unpacked. */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Downloader, VectorArchive } from "../install.types.ts";

export const VECTOR_VERSION = "0.64.0";

/** The release archives of Vector, with the SHA-256 its release lists for each. */
export const VECTOR_ARCHIVES: Partial<Record<NodeJS.Architecture, VectorArchive>> = {
  x64: { target: "x86_64-unknown-linux-musl", sha256: "1f686cb0a3765cf1603e6520805b8101760307a21d0fe5acc503777e8fda57a3" },
  arm64: { target: "aarch64-unknown-linux-musl", sha256: "3be6f8185d735d74013403620b11c8abc1af2fa7c7ebf0da4081dc2438922982" },
};

/**
 * Downloads the release archive with `download`, refuses it unless its SHA-256 is the one pinned for `architecture`, and puts its binary at `path`.
 */
export async function fetchVector(path: string, download: Downloader = downloadOf, architecture: NodeJS.Architecture = process.arch): Promise<void> {
  const archive = VECTOR_ARCHIVES[architecture];
  if (archive === undefined) throw new Error(`no Vector archive is pinned for ${architecture}`);
  const name = `vector-${VECTOR_VERSION}-${archive.target}.tar.gz`;
  const bytes = await download(`https://github.com/vectordotdev/vector/releases/download/v${VECTOR_VERSION}/${name}`);
  refuseUnpinned(name, bytes, archive.sha256);
  unpackBinary(bytes, `./vector-${archive.target}/bin/vector`, path);
}

async function downloadOf(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** Throws unless `bytes`, downloaded as `name`, hash to the `pinned` SHA-256. */
function refuseUnpinned(name: string, bytes: Buffer, pinned: string): void {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== pinned) throw new Error(`${name} has SHA-256 ${sha256}, not the pinned ${pinned}: nothing was installed`);
}

/** Puts the file `member` of the `archive` at `path`. It is moved into place, so a running Vector keeps its own file and a half-unpacked one is never there. */
function unpackBinary(archive: Buffer, member: string, path: string): void {
  const unpacked = mkdtempSync(`${path}-unpack-`);
  try {
    renameSync(extracted(archive, member, unpacked), path);
  } finally {
    rmSync(unpacked, { recursive: true, force: true });
  }
}

/** The path of `member`, unpacked from `archive` inside `folder`. */
function extracted(archive: Buffer, member: string, folder: string): string {
  writeFileSync(join(folder, "archive.tar.gz"), archive);
  execFileSync("tar", ["-xzf", join(folder, "archive.tar.gz"), "-C", folder, member]);
  return join(folder, member);
}
