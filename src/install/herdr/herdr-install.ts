// @ts-check
import { createHash } from "node:crypto";
import { renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { herdrVersionOf } from "../herdr-upkeep.ts";
import type { Env } from "../paths.types.ts";
import { runProgram } from "../programs/plugin-install.ts";
import { writeAtomic } from "../write-atomic.ts";

/**
 * The herdr version every machine on this release runs: what `herdr --version` prints on the agents host (read 2026-10-24).
 * When the agents host moves herdr, this moves in the same atomaut release, with `HERDR_VERSION` in `install.sh`.
 */
export const TOOL_HERDR_VERSION = "0.9.3";

export class HerdrInstallRefusal extends Error {}

export const HERDR_MANIFEST_URL = "https://herdr.dev/latest.json";
export const HERDR_INSTALL_PAGE = "https://herdr.dev/docs/install/";
const RELEASE_BASE = "https://github.com/herdrdev/herdr/releases/download";

/**
 * Where herdr's own installer puts it: `$HERDR_INSTALL_DIR`, else `~/.local/bin`.
 * @param env the environment, where `HERDR_INSTALL_DIR` may name the folder
 * @param home the person's home folder
 */
export const herdrInstallDir = (env: Env, home: string): string => (env.HERDR_INSTALL_DIR || join(home, ".local", "bin"));

const SAFE_WORD = /^[A-Za-z0-9_./~-]+$/;
const shellWord = (word: string): string => (SAFE_WORD.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

/**
 * The command a person runs by hand to put the pinned herdr in place: the pinned GitHub asset, downloaded to a side file and then moved, so it also replaces a herdr that is running
 * without "text file busy". On a platform with no asset it is herdr's install page.
 * @param platform the platform the command is for
 * @param arch the CPU architecture, as Node names it
 * @param env the environment, where `HERDR_INSTALL_DIR` may name the folder
 */
export function handInstallCommand(platform: NodeJS.Platform, arch: string, env: Env): string {
  const asset = assetOrNull(platform, arch);
  if (asset === null) return `see ${HERDR_INSTALL_PAGE}`;
  const dir = env.HERDR_INSTALL_DIR ? shellWord(env.HERDR_INSTALL_DIR) : "~/.local/bin";
  const side = `${dir}/herdr.download`;
  return `mkdir -p ${dir} && curl -fsSL ${RELEASE_BASE}/v${TOOL_HERDR_VERSION}/herdr-${asset} -o ${side} && chmod +x ${side} && mv ${side} ${dir}/herdr`;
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
  const os = platform === "darwin" ? "macos" : platform === "linux" ? "linux" : null;
  const cpu = arch === "arm64" ? "aarch64" : arch === "x64" ? "x86_64" : null;
  if (os === null || cpu === null) throw new HerdrInstallRefusal(`herdr publishes no build for ${platform} on ${arch}; see ${HERDR_INSTALL_PAGE}`);
  return `${os}-${cpu}`;
}

export type HerdrInstallDeps = Readonly<{
  home: string;
  env: Env;
  platform: NodeJS.Platform;
  arch: string;
  /** The body at `url`, following redirects; THROWS with the reason when it cannot be read. */
  download: (url: string) => Promise<Buffer>;
  /** Write an executable file, mode 755, making its directory. */
  writeExecutable: (path: string, data: Buffer) => void;
  /** Move `from` over `to`. */
  place: (from: string, to: string) => void;
  remove: (path: string) => void;
  /** What `<path> --version` prints, or null when the program cannot run. */
  versionOf: (path: string) => string | null;
}>;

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
export function realHerdrInstallDependencies({ home, env, platform, arch }: Pick<HerdrInstallDeps, "home" | "env" | "platform" | "arch">): HerdrInstallDeps {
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
 * @param deps the machine's seams: the download, the files written, and the version read by running a binary
 * @throws HerdrInstallRefusal with the reason: an unsupported platform, no entry for the pin, an unreachable manifest or download, a checksum that does not match, or a binary that prints another version
 */
export async function installHerdr(deps: HerdrInstallDeps): Promise<{ path: string; version: string }> {
  const asset = herdrAsset(deps.platform, deps.arch);
  const { url, sha256 } = pinnedEntry((await reaching(HERDR_MANIFEST_URL, deps)).toString("utf8"), asset);
  const binary = await reaching(url, deps);
  if (createHash("sha256").update(binary).digest("hex") !== sha256.toLowerCase()) throw new HerdrInstallRefusal(`the download from ${url} does not match its published checksum`);
  const path = join(herdrInstallDir(deps.env, deps.home), "herdr");
  placeVerified(binary, path, deps);
  return { path, version: TOOL_HERDR_VERSION };
}

async function reaching(url: string, deps: HerdrInstallDeps): Promise<Buffer> {
  try {
    return await deps.download(url);
  } catch (err) {
    throw new HerdrInstallRefusal(`${url} could not be read: ${(err as Error).message.split("\n")[0]}`);
  }
}

/**
 * The pinned release's asset URL and SHA-256 for `asset`, from herdr's manifest. REFUSES a manifest with no entry for the pin: the top-level entry is the newest version, never used.
 * @param manifestText the manifest's text, as herdr serves it
 * @param asset the asset name for this machine, such as `macos-aarch64`
 */
function pinnedEntry(manifestText: string, asset: string): { url: string; sha256: string } {
  const manifest = parsedManifest(manifestText);
  const release = isObject(manifest) && isObject(manifest.releases) ? manifest.releases[TOOL_HERDR_VERSION] : undefined;
  if (!isObject(release)) throw new HerdrInstallRefusal(`${HERDR_MANIFEST_URL} lists no herdr ${TOOL_HERDR_VERSION}`);
  const url = stringAt(release.assets, asset);
  const sha256 = stringAt(release.sha256, asset);
  if (url === null || sha256 === null) throw new HerdrInstallRefusal(`${HERDR_MANIFEST_URL} lists no ${asset} build of herdr ${TOOL_HERDR_VERSION}`);
  return { url, sha256 };
}

function parsedManifest(manifestText: string): unknown {
  try {
    return JSON.parse(manifestText);
  } catch {
    throw new HerdrInstallRefusal(`${HERDR_MANIFEST_URL} is not JSON`);
  }
}

/**
 * Write `binary` beside `path`, check that it prints the pinned version, and only then move it to `path`: a binary that is not the pin is removed and never becomes `herdr`.
 * A directory that cannot be written is a refusal too, so onboard names the hand command instead of ending on a bare errno.
 * @param binary the downloaded herdr, checked before it is moved
 * @param path where herdr is put
 * @param deps the machine's seams: the files written, moved and removed, and the version read by running a binary
 */
function placeVerified(binary: Buffer, path: string, deps: HerdrInstallDeps): void {
  const side = `${path}.download`;
  try {
    writePinned(binary, side, deps);
    deps.place(side, path);
  } catch (err) {
    deps.remove(side);
    throw asRefusal(err, path);
  }
}

function writePinned(binary: Buffer, side: string, deps: HerdrInstallDeps): void {
  deps.writeExecutable(side, binary);
  const printed = deps.versionOf(side);
  if (printed === null || herdrVersionOf(printed) !== TOOL_HERDR_VERSION) {
    throw new HerdrInstallRefusal(`the download prints ${printed === null ? "nothing, so it cannot run here" : `"${printed.trim()}"`}, not herdr ${TOOL_HERDR_VERSION}`);
  }
}

function asRefusal(err: unknown, path: string): HerdrInstallRefusal {
  if (err instanceof HerdrInstallRefusal) return err;
  return new HerdrInstallRefusal(`${path} could not be written: ${(err as Error).message.split("\n")[0]}`);
}
