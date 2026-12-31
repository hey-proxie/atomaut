// @ts-check
import { createHash } from "node:crypto";
import { renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import { herdrVersionOf } from "../herdr-upkeep/herdr-upkeep.ts";
import type { Environment } from "../paths.types.ts";
import { runProgram } from "../programs/plugin-install.ts";
import { writeAtomic } from "../write-atomic.ts";
import type { HerdrInstallDependencies, InstalledHerdr, PinnedEntry } from "./herdr-install.types.ts";

/**
 * The herdr version every machine on this release runs: what `herdr --version` prints on the agents host (read 2026-10-24).
 * When the agents host moves herdr, this moves in the same atomaut release, with `HERDR_VERSION` in `install.sh`.
 */
export const TOOL_HERDR_VERSION = "0.9.3";

export class HerdrInstallRefusalError extends Error {
  override name = "HerdrInstallRefusalError";
}

export const HERDR_MANIFEST_URL = "https://herdr.dev/latest.json";
export const HERDR_INSTALL_PAGE = "https://herdr.dev/docs/install/";
const RELEASE_BASE = "https://github.com/herdrdev/herdr/releases/download";

/**
 * Where herdr's own installer puts it: `$HERDR_INSTALL_DIR`, else `~/.local/bin`.
 * @param environment the environment, where `HERDR_INSTALL_DIR` may name the folder
 * @param home the person's home folder
 */
export const herdrInstallDirectory = (environment: Environment, home: string): string => (environment.HERDR_INSTALL_DIR || join(home, ".local", "bin"));

const SAFE_WORD = /^[A-Za-z0-9_./~-]+$/;
const shellWord = (word: string): string => (SAFE_WORD.test(word) ? word : `'${word.replaceAll("'", String.raw`'\''`)}'`);

/**
 * The command a person runs by hand to put the pinned herdr in place: the pinned GitHub asset, downloaded to a side file and then moved, so it also replaces a herdr that is running
 * without "text file busy". On a platform with no asset it is herdr's install page.
 * @param platform the platform the command is for
 * @param arch the CPU architecture, as Node names it
 * @param environment the environment, where `HERDR_INSTALL_DIR` may name the folder
 */
export function handInstallCommand(platform: NodeJS.Platform, arch: string, environment: Environment): string {
  const asset = assetOrNull(platform, arch);
  if (asset === null) return `see ${HERDR_INSTALL_PAGE}`;
  const directory = environment.HERDR_INSTALL_DIR ? shellWord(environment.HERDR_INSTALL_DIR) : "~/.local/bin";
  const side = `${directory}/herdr.download`;
  return `mkdir -p ${directory} && curl -fsSL ${RELEASE_BASE}/v${TOOL_HERDR_VERSION}/herdr-${asset} -o ${side} && chmod +x ${side} && mv ${side} ${directory}/herdr`;
}

function assetOrNull(platform: NodeJS.Platform, arch: string): string | null {
  try {
    return herdrAsset(platform, arch);
  } catch {
    return null;
  }
}

/**
 * The asset for this machine, named as herdr names them: `macos-aarch64`, `linux-x86_64`. REFUSES any other platform.
 * @param platform the platform Node reports, such as `darwin` or `linux`
 * @param arch the CPU architecture, as Node names it, such as `arm64` or `x64`
 */
export function herdrAsset(platform: NodeJS.Platform, arch: string): string {
  const os = platform === "darwin" ? "macos" : (platform === "linux" ? "linux" : null);
  const cpu = arch === "arm64" ? "aarch64" : (arch === "x64" ? "x86_64" : null);
  if (os === null || cpu === null) throw new HerdrInstallRefusalError(`herdr publishes no build for ${platform} on ${arch}; see ${HERDR_INSTALL_PAGE}`);
  return `${os}-${cpu}`;
}

/** How long the download of herdr may take. */
const DOWNLOAD_TIMEOUT_MS = 120_000;

/**
 * The install's seams on this machine: the download over the network, the files written for real, and the version read by running the binary. What onboard and `doctor --fix` install herdr with.
 * @param machine the machine's home folder, environment, platform and CPU architecture
 * @param machine.home the person's home folder
 * @param machine.env the environment
 * @param machine.platform the platform Node reports
 * @param machine.arch the CPU architecture, as Node names it
 */
export function realHerdrInstallDependencies({ home, env, platform, arch }: Pick<HerdrInstallDependencies, "home" | "env" | "platform" | "arch">): HerdrInstallDependencies {
  return {
    home, env, platform, arch,
    download: downloadBody,
    writeExecutable: (path, data) => writeAtomic(path, data, 0o755),
    place: (from, to) => renameSync(from, to),
    remove: (path) => rmSync(path, { force: true }),
    versionOf: (path) => { const result = runProgram(path, ["--version"]); return result.status === 0 ? result.stdout : null; },
  };
}

async function downloadBody(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const stringAt = (from: unknown, key: string): string | null => (isObject(from) && typeof from[key] === "string" ? from[key] : null);

/**
 * Put the pinned herdr in herdr's install dir. @returns where it is, and the version it prints
 * Herdr's own script installs the newest herdr and has no version flag, so the version would depend on the day a machine is set up; this reads the pinned entry of herdr's manifest instead.
 * @param dependencies the machine's seams: the download, the files written, and the version read by running a binary
 * @throws HerdrInstallRefusalError with the reason: an unsupported platform, no entry for the pin, an unreachable manifest or download, a checksum that does not match, or a binary that prints another version
 */
export async function installHerdr(dependencies: HerdrInstallDependencies): Promise<InstalledHerdr> {
  const asset = herdrAsset(dependencies.platform, dependencies.arch);
  const manifest = await reaching(HERDR_MANIFEST_URL, dependencies);
  const { url, sha256 } = pinnedEntry(manifest.toString("utf8"), asset);
  const binary = await reaching(url, dependencies);
  if (createHash("sha256").update(binary).digest("hex") !== sha256.toLowerCase()) throw new HerdrInstallRefusalError(`the download from ${url} does not match its published checksum`);
  const path = join(herdrInstallDirectory(dependencies.env, dependencies.home), "herdr");
  placeVerified(binary, path, dependencies);
  return { path, version: TOOL_HERDR_VERSION };
}

async function reaching(url: string, dependencies: HerdrInstallDependencies): Promise<Buffer> {
  try {
    return await dependencies.download(url);
  } catch (error) {
    throw new HerdrInstallRefusalError(`${url} could not be read: ${(error as Error).message.split("\n", 1)[0]}`);
  }
}

/**
 * The pinned release's asset URL and SHA-256 for `asset`, from herdr's manifest. REFUSES a manifest with no entry for the pin: the top-level entry is the newest version, never used.
 * @param manifestText the manifest's text, as herdr serves it
 * @param asset the asset name for this machine, such as `macos-aarch64`
 */
function pinnedEntry(manifestText: string, asset: string): PinnedEntry {
  const manifest = parsedManifest(manifestText);
  const release = isObject(manifest) && isObject(manifest.releases) ? manifest.releases[TOOL_HERDR_VERSION] : undefined;
  if (!isObject(release)) throw new HerdrInstallRefusalError(`${HERDR_MANIFEST_URL} lists no herdr ${TOOL_HERDR_VERSION}`);
  const url = stringAt(release.assets, asset);
  const sha256 = stringAt(release.sha256, asset);
  if (url === null || sha256 === null) throw new HerdrInstallRefusalError(`${HERDR_MANIFEST_URL} lists no ${asset} build of herdr ${TOOL_HERDR_VERSION}`);
  return { url, sha256 };
}

function parsedManifest(manifestText: string): unknown {
  try {
    return JSON.parse(manifestText);
  } catch {
    throw new HerdrInstallRefusalError(`${HERDR_MANIFEST_URL} is not JSON`);
  }
}

/**
 * Write `binary` beside `path`, check that it prints the pinned version, and only then move it to `path`: a binary that is not the pin is removed and never becomes `herdr`.
 * A directory that cannot be written is a refusal too, so onboard names the hand command instead of ending on a bare errno.
 * @param binary the downloaded herdr, checked before it is moved
 * @param path where herdr is put
 * @param dependencies the machine's seams: the files written, moved and removed, and the version read by running a binary
 */
function placeVerified(binary: Buffer, path: string, dependencies: HerdrInstallDependencies): void {
  const side = `${path}.download`;
  try {
    writePinned(binary, side, dependencies);
    dependencies.place(side, path);
  } catch (error) {
    dependencies.remove(side);
    throw asRefusal(error, path);
  }
}

function writePinned(binary: Buffer, side: string, dependencies: HerdrInstallDependencies): void {
  dependencies.writeExecutable(side, binary);
  const printed = dependencies.versionOf(side);
  if (printed === null || herdrVersionOf(printed) !== TOOL_HERDR_VERSION) {
    throw new HerdrInstallRefusalError(`the download prints ${printed === null ? "nothing, so it cannot run here" : `"${printed.trim()}"`}, not herdr ${TOOL_HERDR_VERSION}`);
  }
}

function asRefusal(error: unknown, path: string): HerdrInstallRefusalError {
  if (error instanceof HerdrInstallRefusalError) return error;
  return new HerdrInstallRefusalError(`${path} could not be written: ${(error as Error).message.split("\n", 1)[0]}`);
}
