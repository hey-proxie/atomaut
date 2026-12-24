/**
 * Shared fixtures of the host-kernel tests: a clean host held in a map, a refused read, the scratch directory and the fixed clock. Nothing here reads this machine.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { HANG_CONF, HANG_CONF_PATH, HANG_SETTINGS, PSTORE_ROOT, type HostReads } from "../host-kernel.ts";

/** The text of the module and of the hang-settings code it re-exports: the source-scanning guards cover both, since the sudo texts and the file's path live in the second. */
export const hostKernelSource = (): string => ["../host-kernel.ts", "../hang-settings.ts"].map((file) => readFileSync(new URL(file, import.meta.url), "utf8")).join("\n");
export const NOW = Date.parse("2026-10-08T12:00:00Z");
export const HOUR = 3_600_000;
export const BOOT = ["vmlinuz", "vmlinuz.old", "vmlinuz-7.0.0-34-generic", "vmlinuz-7.0.0-38-generic", "config-7.0.0-38-generic", "initrd.img-7.0.0-38-generic"];
export const scratch = mkdtempSync(join(tmpdir(), "host-kernel-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

export const KDUMP = "/sys/kernel/kexec_crash_loaded";
export const RECORD = `${PSTORE_ROOT}/1792941657/001/dmesg.txt`;
/**
 * A host's files as `readFile` and `listDir` see them, held in a map: a string is a file's text, an Error is what a read of it throws. A directory is any prefix of a path, and
 * one nothing lies under throws ENOENT. The default is a CLEAN host: the file as {@link HANG_CONF} prints it, the live values equal to it, kdump loaded, a record this user can read.
 * @param [over] a path set to null is removed
 */
export function cleanHost(over: Record<string, string | Error | null> = {}): HostReads {
  const files = hostFiles(over);
  return { readFile: (path) => readFrom(files, path), listDir: (path) => listFrom(files, path) };
}

function hostFiles(over: Record<string, string | Error | null>): Map<string, string | Error> {
  const files = new Map<string, string | Error>([[HANG_CONF_PATH, HANG_CONF], [KDUMP, "1\n"], [RECORD, "Panic#1 Part1"],
    ...HANG_SETTINGS.map(({ key, value }): [string, string] => [`/proc/sys/kernel/${key}`, `${value}\n`])]);
  for (const [path, content] of Object.entries(over)) { if (content === null) files.delete(path); else files.set(path, content); }
  return files;
}

function readFrom(files: Map<string, string | Error>, path: string): string {
  const content = files.get(path);
  if (content === undefined) throw errnoOf("ENOENT", path);
  if (content instanceof Error) throw content;
  return content;
}

function listFrom(files: Map<string, string | Error>, path: string): string[] {
  const refused = files.get(path);
  if (refused instanceof Error) throw refused;
  const below = [...files.keys()].filter((p) => p.startsWith(`${path}/`)).map((p) => p.slice(path.length + 1).split("/")[0]);
  if (below.length === 0) throw errnoOf("ENOENT", path);
  return [...new Set(below)];
}

function errnoOf(code: string, path: string) {
  return Object.assign(new Error(`${code}: ${path}`), { code, path });
}
export const refusal = (path: string) => Object.assign(new Error(`EACCES: permission denied, open '${path}'`), { code: "EACCES", path });
