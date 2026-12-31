// @ts-check
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";

import { writeAtomic } from "../write-atomic.ts";
import type { BunDependencies, BunInstall, DirectoryRecord, PathCheck } from "./bun.types.ts";

export class BunRefusalError extends Error {
  override name = "BunRefusalError";
}

export const bunReleaseUrl = (asset: string) => `https://github.com/oven-sh/bun/releases/latest/download/${asset}.zip`;

/**
 * Where onboard puts bun, and where the terminal service looks first.
 * @param home the machine's home directory
 */
export const bunHomePath = (home: string) => join(home, ".bun", "bin", "bun");

const EOCD = 0x06_05_4b_50;
const CENTRAL = 0x02_01_4b_50;
const LOCAL = 0x04_03_4b_50;
const STORED = 0;
const DEFLATED = 8;
/** The end record is 22 bytes and may be followed by a comment of up to 65535. */
const EOCD_SEARCH = 22 + 0xff_ff;

/** The real seams for the `machine` (its home, env, platform and CPU): bun's release zip fetched over HTTPS, and the binary written with mode 755. Onboard and `doctor --fix`'s reinstall of a herdr plugin (A11-500) install bun with them. */
export function realBunDependencies(machine: Pick<BunDependencies, "home" | "env" | "platform" | "arch">): BunDependencies {
  return {
    ...machine,
    exists: existsSync,
    download: async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new BunRefusalError(`${url} answered ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    },
    writeExecutable: (path, data) => writeAtomic(path, data, 0o755),
  };
}

/**
 * The `bun` this machine has, installing it into `~/.bun/bin` when it has none. It is installed for the web terminal service, since the herdr web ui runs on bun.
 * It writes only `~/.bun/bin/bun`, where bun's installer puts it, so a later `bun upgrade` finds it.
 * @param dependencies the machine's home, env and platform, and the seams that fetch and write bun
 * @returns its path, and whether this call installed it
 */
export async function ensureBun(dependencies: BunDependencies): Promise<BunInstall> {
  const found = findBun(dependencies.home, dependencies.env.PATH, dependencies.exists);
  if (found !== null) return { path: found, installed: false };
  const asset = bunAsset(dependencies.platform, dependencies.arch);
  const zip = await dependencies.download(bunReleaseUrl(asset));
  const path = bunHomePath(dependencies.home);
  dependencies.writeExecutable(path, zipEntry(zip, "bun"));
  return { path, installed: true };
}

/**
 * The bytes of the entry whose name is `name` or ends `/<name>`, from a zip held in memory. PURE. REFUSES a buffer that is not a zip, an absent
 * entry, a compression other than stored or deflate, and an entry whose CRC-32 does not match.
 * It reads the zip with node's zlib, since bun's installer needs `unzip`, which a minimal Linux image lacks. A CRC mismatch refuses a truncated download before it can become a `bun` that crashes at its first start.
 * @param zip the release zip's bytes
 * @param name the entry to read, by its file name
 */
export function zipEntry(zip: Buffer, name: string): Buffer {
  const end = endRecordAt(zip);
  const count = zip.readUInt16LE(end + 10);
  const first = zip.readUInt32LE(end + 16);
  let record: DirectoryRecord | undefined;
  for (let entryIndex = 0; entryIndex < count; entryIndex++) {
    record = directoryRecord(zip, record?.next ?? first);
    if (record.entry === name || record.entry.endsWith(`/${name}`)) return entryData(zip, record);
  }
  throw new BunRefusalError(`the zip holds no ${name}`);
}

function endRecordAt(zip: Buffer): number {
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - EOCD_SEARCH); at--) {
    if (zip.readUInt32LE(at) === EOCD) return at;
  }
  throw new BunRefusalError("the download is not a zip file");
}

function directoryRecord(zip: Buffer, at: number): DirectoryRecord {
  if (zip.readUInt32LE(at) !== CENTRAL) throw new BunRefusalError("the zip's directory is damaged");
  return {
    method: zip.readUInt16LE(at + 10),
    crc: zip.readUInt32LE(at + 16),
    size: zip.readUInt32LE(at + 20),
    next: at + 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32),
    local: zip.readUInt32LE(at + 42),
    entry: zip.toString("utf8", at + 46, at + 46 + zip.readUInt16LE(at + 28)),
  };
}

function entryData(zip: Buffer, { entry, method, crc, size, local }: DirectoryRecord): Buffer {
  if (zip.readUInt32LE(local) !== LOCAL) throw new BunRefusalError(`the zip's entry ${entry} is damaged`);
  if (method !== STORED && method !== DEFLATED) throw new BunRefusalError(`the zip's entry ${entry} uses compression method ${method}`);
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const raw = zip.subarray(start, start + size);
  const data = method === STORED ? Buffer.from(raw) : inflateRawSync(raw);
  if (crc32(data) !== crc) throw new BunRefusalError(`the zip's entry ${entry} does not match its checksum: the download was cut short`);
  return data;
}

/**
 * The `bun` the terminal service runs: `~/.bun/bin/bun`, else the first on `path`, else null.
 * @param home the machine's home directory
 * @param path the machine's PATH, or undefined when it has none
 * @param isPresent whether a file is there
 */
export function findBun(home: string, path: string | undefined, isPresent: PathCheck): string | null {
  const candidates = [bunHomePath(home), ...(path ?? "").split(delimiter).filter((directory) => directory.startsWith("/")).map((directory) => join(directory, "bun"))];
  return candidates.find((candidate) => isPresent(candidate)) ?? null;
}

/**
 * The release asset for this machine, named as bun names them: `bun-darwin-aarch64`, `bun-linux-x64`. REFUSES any other platform.
 * @param platform the machine's platform, as node names it
 * @param arch the machine's CPU, as node names it
 */
export function bunAsset(platform: NodeJS.Platform, arch: string): string {
  const os = platform === "darwin" ? "darwin" : (platform === "linux" ? "linux" : null);
  const cpu = arch === "arm64" ? "aarch64" : (arch === "x64" ? "x64" : null);
  if (os === null || cpu === null) throw new BunRefusalError(`bun publishes no build for ${platform} on ${arch}: install bun yourself, then run onboard again`);
  return `bun-${os}-${cpu}`;
}
