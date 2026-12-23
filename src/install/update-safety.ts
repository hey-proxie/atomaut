#!/usr/bin/env node
// @ts-check
// module: the status file `update` writes and `doctor` reads (A11-90, A11-169)
//
// AN UPDATE NO LONGER WAITS FOR A QUIET MOMENT. herdr runs in a service of its own and each run is pinned to the version it started on, so swapping `current` and restarting the instance and ui
// touches no worker (A11-169); a BREAKING release drains instead (`update-drain.ts`). What stays is the record of what the last run saw, so `doctor` can say how far behind the install is,
// and since when, without the network. Where the file cannot be read it is `unreadable`, and `unreadable` is never read as clean.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { agentOrgHome, type Env } from "./paths.ts";
import { writeAtomic } from "./write-atomic.ts";
import { agoWords } from "../lib/ago-words.ts";
import { attempt } from "../lib/attempt.ts";

export const HOUR_MS = 3600e3;

/** How old the auto-update's last check may be before it says nothing about now (HEY-280): six of its ten-minute runs. */
export const UPDATE_STALE_MS = HOUR_MS;

/** What `update` last saw, for `doctor` to say how far behind the install is, and since when, without the network. */
export type UpdateStatus = Readonly<{
  checkedAt: string;
  channel: "release" | "main";
  /** The version `current` names (`v0.273.0`, or `main-<sha>`), or the checkout's release tag or short commit before the install has migrated. */
  installed: string;
  /** The newest release tag, or `main` on the main channel. */
  latest: string;
  /** When `latest` was cut: its commit's date. */
  latestSince: string;
}>;

export const updateStatusPath = (env: Env, home: string): string => join(agentOrgHome(env, home), "update-status.json");

/**
 * The file that says a person turned automatic updates off (HEY-280): `atomaut stop auto-update` and `onboard --no-auto-update` write it, and `atomaut start auto-update` removes it.
 * @param env the environment that may name the home
 * @param home the person's home directory
 */
export const updatesOffPath = (env: Env, home: string): string => join(agentOrgHome(env, home), "auto-update-off");
export const UPDATES_OFF_TEXT = "Automatic updates were turned off on purpose. `atomaut start auto-update` turns them on.\n";

/**
 * What the status file holds: nothing yet (`absent`), a status, or a file that cannot be read or is not a status (`unreadable`). The last is never
 * read as clean: `doctor` fails on it, and the run that reads it writes the file again.
 */
export type StatusFile = { kind: "absent" } | { kind: "unreadable"; why: string } | { kind: "status"; status: UpdateStatus };

export function readUpdateStatus(path: string, read: (path: string) => string | null = readStatusText): StatusFile {
  const reading = attempt(() => read(path));
  if (!reading.ok) return { kind: "unreadable", why: (reading.error as Error).message };
  const text = reading.value;
  if (text === null) return { kind: "absent" };
  const parsed = attempt(() => parseStatus(JSON.parse(text)));
  if (!parsed.ok) return { kind: "unreadable", why: "it is not valid JSON" };
  return parsed.value === null ? { kind: "unreadable", why: "it is not an update status" } : { kind: "status", status: parsed.value };
}

/**
 * When the auto-update last checked (ms), or null when `file` does not say. PURE.
 * @param file the status file as read
 */
export function lastCheckOf(file: StatusFile): number | null {
  const at = file.kind === "status" ? Date.parse(file.status.checkedAt) : Number.NaN;
  return Number.isNaN(at) ? null : at;
}

/**
 * Whether a check made `at` says nothing about `now`: it is older than {@link UPDATE_STALE_MS}, or its time is not known. PURE.
 * @param at when the check was made (ms), or null when that is not known
 * @param now the moment it is asked (ms)
 */
export const isOldCheck = (at: number | null, now: number): boolean => at === null || now - at > UPDATE_STALE_MS;

/**
 * When a check was made, in words: `3 d 1 h ago`, or `at` the text of a time that cannot be read. PURE.
 * @param checkedAt the check's time, as the status file holds it
 * @param now the moment it is said (ms)
 */
export function checkedWords(checkedAt: string, now: number): string {
  const at = Date.parse(checkedAt);
  return Number.isNaN(at) ? `at ${checkedAt}` : `${agoWords(at, now)} ago`;
}

/** The status file's text, or null when there is no file. Any other read failure throws: a file that cannot be read is not an absent one. */
export function readStatusText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

function parseStatus(value: unknown): UpdateStatus | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const text = (key: string): string | undefined => (typeof record[key] === "string" ? record[key] : undefined);
  const checkedAt = text("checkedAt");
  const installed = text("installed");
  const latest = text("latest");
  const latestSince = text("latestSince");
  const isUnknownState = checkedAt === undefined || installed === undefined || latest === undefined || latestSince === undefined;
  if (isUnknownState) return null;
  if (record.channel !== "release" && record.channel !== "main") return null;
  return { checkedAt, channel: record.channel, installed, latest, latestSince };
}

/** Writes the status file whole, through a temporary file, as the other files the install owns are written. */
export function writeUpdateStatus(path: string, status: UpdateStatus): void {
  writeAtomic(path, `${JSON.stringify(status, null, 2)}\n`, 0o644);
}
