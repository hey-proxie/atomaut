import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { describe } from "../hang-settings.ts";

/**
 * Reads the running kernel's release and the newest installed kernel of the same flavour from `/boot`, and orders them by version number. A refused read is `not-read`, never up to date.
 */

export type KernelReading = { state: "newer" | "current" | "not-read", running?: string, installed?: string, why?: string };

export const realUname = () => execFileSync("uname", ["-r"], { encoding: "utf8", timeout: 10_000 });
export const realBootEntries = () => readdirSync("/boot");

/**
 * A read that was refused is `not-read`, never up to date: an unlisted `/boot` and an equal pair of kernels would otherwise look the same.
 * @param uname reads the running release
 * @param bootEntries lists the names in `/boot`
 */
export function kernelReading(uname: () => string, bootEntries: () => string[]): KernelReading {
  const release = readRelease(uname);
  if ("why" in release) return { state: "not-read", why: release.why };
  const names = readBootEntries(bootEntries);
  if ("why" in names) return { state: "not-read", running: release.value, why: names.why };
  return orderedReading(release.value, names.value);
}

function orderedReading(running: string, entries: string[]): KernelReading {
  const parsed = parseRelease(running);
  if (parsed === null) return { state: "not-read", running, why: `\`${running}\` is not a kernel release this reader knows how to order` };
  const installed = newestInstalled(entries, parsed.flavour);
  if (installed === null) return { state: "not-read", running, why: `/boot lists no \`vmlinuz-*-${parsed.flavour}\`, so what is installed is unknown rather than equal` };
  const order = compareNums(parseRelease(installed)?.nums ?? [], parsed.nums);
  return { state: order > 0 ? "newer" : "current", running, installed };
}

type Attempt<T> = { value: T } | { why: string };

function readRelease(uname: () => string): Attempt<string> {
  try {
    return { value: uname().trim() };
  } catch (cause) {
    return { why: `the running kernel (uname -r) could not be read: ${describe(cause)}` };
  }
}

function readBootEntries(bootEntries: () => string[]): Attempt<string[]> {
  try {
    return { value: bootEntries() };
  } catch (cause) {
    return { why: `/boot could not be listed: ${describe(cause)}` };
  }
}

/**
 * Splits a release such as `7.0.0-38-generic` into its numbers and flavour.
 * @param release the kernel's release name
 * @returns the numbers and flavour, or null for a name that is not a kernel release
 */
export function parseRelease(release: string): { nums: number[]; flavour: string; } | null {
  const match = /^(\d+)\.(\d+)\.(\d+)-(\d+)-([a-z][\w.+]*)$/.exec(release);
  return match === null ? null : { nums: match.slice(1, 5).map(Number), flavour: match[5] };
}

/**
 * VERSION ORDER, never string order: `7.0.0-100` is newer than `7.0.0-38`.
 * @param left the numbers of one release
 * @param right the numbers of the other
 */
function compareNums(left: number[], right: number[]): number {
  const at = left.findIndex((n, i) => n !== right[i]);
  return at === -1 ? 0 : left[at] - right[at];
}

/**
 * The newest installed kernel OF THE RUNNING FLAVOUR, from the names in `/boot`. `vmlinuz`, `vmlinuz.old` and anything that is not
 * `vmlinuz-<release>` are not kernels here.
 * @param bootEntries the names in `/boot`
 * @param flavour the flavour of the running kernel
 */
function newestInstalled(bootEntries: string[], flavour: string): string | null {
  const releases = bootEntries.filter((n) => n.startsWith("vmlinuz-")).map((n) => n.slice("vmlinuz-".length))
    .map((release) => ({ release, parsed: parseRelease(release) }))
    .filter(({ parsed }) => parsed !== null && parsed.flavour === flavour);
  if (releases.length === 0) return null;
  return releases.reduce((best, next) => (compareNums(next.parsed?.nums ?? [], best.parsed?.nums ?? []) > 0 ? next : best)).release;
}
