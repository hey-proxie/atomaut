/** Test support: the host, the manifest and the download that `herdr-scratch.test.ts` and `herdr-scratch.e2e.test.ts` share. */
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { herdrRows } from "../doctor/rows/herdr-rows.ts";
import { HERDR_MANIFEST_URL, herdrAsset, TOOL_HERDR_VERSION } from "./herdr-install.ts";
import type { HostRun, Leave, ScratchResult } from "./herdr-scratch.types.ts";

export const MACHINE_WIDE = ["tailscale", "systemctl", "launchctl", "herdr"] as const;
export const ASSET = herdrAsset(process.platform, process.arch);
export const PINNED_URL = `https://github.com/herdrdev/herdr/releases/download/v${TOOL_HERDR_VERSION}/herdr-${ASSET}`;
export const printing = (version: string): Buffer => Buffer.from(`#!/bin/sh\necho "herdr ${version}"\n`);
export const PINNED_BINARY = printing(TOOL_HERDR_VERSION);
export const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** herdr.dev's manifest with the pinned release listed for this machine's asset, and the real SHA-256 of the stub binary. */
export const MANIFEST = JSON.stringify({ version: "0.9.5", releases: { [TOOL_HERDR_VERSION]: { assets: { [ASSET]: PINNED_URL }, sha256: { [ASSET]: sha(PINNED_BINARY) } } } });

/** The bodies a `download` serves by default: the manifest and the pinned stub binary. */
const STANDARD_BODIES: Readonly<Record<string, Buffer>> = { [HERDR_MANIFEST_URL]: Buffer.from(MANIFEST), [PINNED_URL]: PINNED_BINARY };

/** A `download` that serves `bodies` (the manifest and the pinned stub binary by default) and records each url it was asked for. */
export function serving(bodies: Readonly<Record<string, Buffer>> = STANDARD_BODIES) {
  const asked: string[] = [];
  const download = async (url: string): Promise<Buffer> => {
    asked.push(url);
    const body = bodies[url];
    if (body === undefined) throw new Error("answered 404");
    return body;
  };
  return { download, asked };
}

/** The text of a program called `name` that logs its arguments to `log`, and prints `printed` for `--version`. */
const spy = (name: string, log: string, printed = ""): string => `#!/bin/sh\necho "${name} $*" >> "${log}"\n${printed === "" ? "" : `[ "$1" = "--version" ] && echo "${printed}"\n`}exit 1\n`;

/** A host: a home with a file in it, spies for the machine-wide programs first on PATH (the host's herdr prints the pin), and a working directory for the command, all under `work`. */
export function hostMachine(work: string = temporaryDirectory("herdr-scratch-test-")) {
  const [bin, home, temporary, cwd] = ["bin", "home", "tmp", "cwd"].map((name) => join(work, name));
  const log = join(work, "spy.log");
  for (const directory of [bin, home, temporary, cwd]) mkdirSync(directory);
  writeFileSync(log, "");
  writeFileSync(join(home, ".hostrc"), "export PATH=/host\n");
  for (const name of MACHINE_WIDE) {
    writeFileSync(join(bin, name), spy(name, log, name === "herdr" ? `herdr ${TOOL_HERDR_VERSION}` : ""));
    chmodSync(join(bin, name), 0o755);
  }
  return { work, bin, home, temp: temporary, cwd, out: join(cwd, "out"), log, spied: () => readFileSync(log, "utf8").split("\n").filter((line) => line !== "") };
}

type Host = ReturnType<typeof hostMachine>;

/** The environment variables a run on the host changes. */
const HOST_VARIABLES = ["PATH", "HOME", "TMPDIR", "HERDR_INSTALL_DIR", "HERDR_SOCKET_PATH"] as const;

/** Runs `body` as a process on the `host`: its PATH, HOME, TMPDIR and HERDR_INSTALL_DIR are the host's, and are put back after. */
export async function onHost<T>(host: Host, body: HostRun<T>): Promise<T> {
  const leave = enterHost(host);
  try {
    return await body();
  } finally {
    leave();
  }
}

/** Points this process's PATH, HOME, TMPDIR, HERDR_INSTALL_DIR and HERDR_SOCKET_PATH at the `host`. @returns what puts them back */
function enterHost(host: Host): Leave {
  const saved = HOST_VARIABLES.map((name) => process.env[name]);
  Object.assign(process.env, { PATH: `${host.bin}:${process.env.PATH ?? ""}`, HOME: host.home, TMPDIR: host.temp, HERDR_INSTALL_DIR: join(host.home, "host-herdr"), HERDR_SOCKET_PATH: "/host/herdr.sock" });
  return () => { for (const [index, name] of HOST_VARIABLES.entries()) { putBack(name, saved[index]); } };
}

/** Sets the variable `name` of this process's environment to `value`, or removes it when `value` is undefined. */
function putBack(name: string, value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

/** Whether `path` is `except` or in it. */
const isWithin = (path: string, except: string): boolean => except !== "" && (path === except || path.startsWith(`${except}/`));

/** The mode and text of the file at `path`, or "directory". */
const describe = (path: string): string => (statSync(path).isFile() ? `${(statSync(path).mode & 0o777).toString(8)} ${readFileSync(path, "utf8")}` : "directory");

/** Every file under `directory` with its mode and text, by relative path, leaving out the subtree `except`. */
export function snapshot(directory: string, except = ""): Record<string, string> {
  const paths = (readdirSync(directory, { recursive: true }) as string[]).map((name) => join(directory, name)).filter((path) => !isWithin(path, except));
  return Object.fromEntries(paths.map((path) => [relative(directory, path), describe(path)]));
}

/** The scratch install's path under `out`. */
export const scratchHerdr = (out: string): string => join(out, "machine", ".local", "bin", "herdr");

export const lines = (result: ScratchResult): string[] => result.out.split("\n");

/** The herdr rows read with `which` and `version` for herdr, on Linux. */
export const readRows = (which: string | null, version: string | null) => herdrRows({ which: () => which, herdrVersion: () => version, platform: "linux", arch: "x64", env: {} });

/** A download that fails: there is no network. */
export const refusedDownload = async (): Promise<Buffer> => { throw new Error("no network"); };
