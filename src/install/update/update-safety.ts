#!/usr/bin/env node
// @ts-check
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { agentOrgHome } from "../paths.ts";
import { writeAtomic } from "../write-atomic.ts";
import { agoWords } from "../../lib/ago-words.ts";
import { attempt } from "../../lib/attempt.ts";
import type { Env as Environment } from "../paths.types.ts";
import type { StatusFile, StatusReader, UpdateStatus } from "./update-safety.types.ts";

export const HOUR_MS = 3600e3;

/** How old the auto-update's last check may be before it says nothing about now (HEY-280): six of its ten-minute runs. */
export const UPDATE_STALE_MS = HOUR_MS;

export const updateStatusPath = (environment: Environment, home: string): string => join(agentOrgHome(environment, home), "update-status.json");

/**
 * The file that says a person turned automatic updates off (HEY-280): `atomaut stop auto-update` and `onboard --no-auto-update` write it, and `atomaut start auto-update` removes it.
 * @param environment the environment that may name the home
 * @param home the person's home directory
 */
export const updatesOffPath = (environment: Environment, home: string): string => join(agentOrgHome(environment, home), "auto-update-off");
export const UPDATES_OFF_TEXT = "Automatic updates were turned off on purpose. `atomaut start auto-update` turns them on.\n";

export function readUpdateStatus(path: string, read: StatusReader = readStatusText): StatusFile {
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
  const at = file.kind === "status" ? Date.parse(file.status.checkedAt) : NaN;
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

/**
 * The status file's text, or null when there is no file. Any other read failure throws: a file that cannot be read is not an absent one.
 * @param path the status file's path
 */
export function readStatusText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function parseStatus(value: unknown): UpdateStatus | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const texts = statusTextsOf(record);
  if (texts === null) return null;
  if (record.channel !== "release" && record.channel !== "main") return null;
  const { checkedAt, installed, latest, latestSince } = texts;
  return { checkedAt, channel: record.channel, installed, latest, latestSince };
}

function statusTextsOf(record: Record<string, unknown>): Omit<UpdateStatus, "channel"> | null {
  const text = (key: string): string | undefined => (typeof record[key] === "string" ? record[key] : undefined);
  const checkedAt = text("checkedAt");
  const installed = text("installed");
  const latest = text("latest");
  const latestSince = text("latestSince");
  const isUnknownState = checkedAt === undefined || installed === undefined || latest === undefined || latestSince === undefined;
  return isUnknownState ? null : { checkedAt, installed, latest, latestSince };
}

/**
 * Writes the status file whole, through a temporary file, as the other files the install owns are written.
 * @param path the status file's path
 * @param status the status to write
 */
export function writeUpdateStatus(path: string, status: UpdateStatus): void {
  writeAtomic(path, `${JSON.stringify(status, null, 2)}\n`, 0o644);
}
