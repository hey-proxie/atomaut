// @ts-check
/**
 * The status file herdr's upkeep writes and `doctor` reads: the newest herdr and plugin releases the last update saw, and each plugin step that did not take (A11-184, A11-287). Moved out of `herdr-upkeep.ts`
 * (A11-500), which re-exports it.
 * @module
 */
import { join } from "node:path";
import { agentOrgHome } from "../paths.ts";
import type { Env as Environment } from "../paths.types.ts";
import { readStatusText } from "../update/update-safety.ts";
import { writeAtomic } from "../write-atomic.ts";
import type { AgentIntegrationState, HerdrStatus, HerdrStatusFile, NewestOrWhy, PluginFailure, PluginRecord, ReadStatusText, StatusParts } from "./herdr-status.types.ts";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const herdrStatusPath = (environment: Environment, home: string): string => join(agentOrgHome(environment, home), "herdr-status.json");

export function writeHerdrStatus(path: string, status: HerdrStatus): void {
  writeAtomic(path, `${JSON.stringify(status, null, 2)}\n`, 0o644);
}

/**
 * The status file at `path`, read with `read`: absent, a status, or `unreadable` (never read as clean: `doctor` fails on it, and the next upkeep run writes the file again).
 * @param path where the file is
 * @param read reads the file's text, or null when there is none; THROWS when it cannot be read
 */
export function readHerdrStatus(path: string, read: ReadStatusText = readStatusText): HerdrStatusFile {
  const text = textOf(path, read);
  if (typeof text !== "string") return text;
  const parsed = jsonOf(text);
  if (parsed === undefined) return { kind: "unreadable", why: "it is not valid JSON" };
  const status = parseHerdrStatus(parsed);
  return status === null ? { kind: "unreadable", why: "it is not a herdr status" } : { kind: "status", status };
}

/** The text `read` gives for `path`, or the file as absent or unreadable. */
function textOf(path: string, read: ReadStatusText): string | HerdrStatusFile {
  try {
    return read(path) ?? { kind: "absent" };
  } catch (error) {
    return { kind: "unreadable", why: (error as Error).message };
  }
}

/** The value `text` holds as JSON, or undefined when `text` is not JSON. */
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

const isPluginFailure = (value: unknown): value is PluginFailure => isObject(value) && ["command", "tag", "output", "at"].every((key) => typeof value[key] === "string");

/** Whether `value` has the status file's three parts, each of the right kind. */
const hasStatusParts = (value: unknown): value is StatusParts =>
  isObject(value) && typeof value.checkedAt === "string" && isObject(value.herdr) && Array.isArray(value.plugins);

function parseHerdrStatus(value: unknown): HerdrStatus | null {
  if (!hasStatusParts(value)) return null;
  const herdr = newestOrWhy(value.herdr);
  const plugins = value.plugins.map(parsePluginEntry);
  return herdr === null || plugins.includes(null) ? null : { checkedAt: value.checkedAt, herdr, plugins: plugins as PluginRecord[] };
}

/** `{ newest }` or `{ why }` of the status entry `entry`, or null when it holds neither. */
function newestOrWhy(entry: Record<string, unknown>): NewestOrWhy | null {
  if (typeof entry.newest === "string") return { newest: entry.newest };
  return typeof entry.why === "string" ? { why: entry.why } : null;
}

function parsePluginEntry(entry: unknown): PluginRecord | null {
  if (!isObject(entry) || typeof entry.repo !== "string") return null;
  const known = newestOrWhy(entry);
  const failed = parseFailure(entry.failed);
  if (known === null || failed === null) return null;
  return { repo: entry.repo, ...known, ...(failed === undefined ? {} : { failed }) };
}

/** `value`, the `failed` of a plugin entry: absent (`undefined`), a failure, or `null` when it is present and not one. */
function parseFailure(value: unknown): PluginFailure | undefined | null {
  if (value === undefined) return undefined;
  return isPluginFailure(value) ? { command: value.command, tag: value.tag, output: value.output, at: value.at } : null;
}

/**
 * Whether the integration `state` reads is one this herdr BUILD predates (PR review, 2026-12-06): herdr lists every agent it knows -- `current`, `outdated` or `not installed` -- so a
 * build printing no `opencode:` line predates OpenCode, and `herdr integration install opencode` cannot teach it. That is `doctor`'s warning, naming the herdr upgrade (a person's
 * step), and never `herdrUpkeep`'s reinstall: a failed retry every ten minutes on a frozen fleet is noise. claude and codex are never so: a herdr that does not list those is broken,
 * and the idempotent install is its repair.
 */
export function isUnknownToHerdr(state: AgentIntegrationState): boolean {
  return state.name === "opencode" && state.state === "missing" && state.detail === "not listed by herdr";
}
