// @ts-check
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { stateEntryPath } from "../host/host-config.ts";
import { thrownFields } from "../lib/thrown.ts";
import { DEFAULT_GRACE_MINUTES, parseCheck } from "./ruling-check.ts";
import type { RecordLine, Ruling } from "./ruling-check.types.ts";
import type { MainOptions, RecordRulingInput, RecordRulingResult, RecordText, RefusalInput, RulingRecord } from "./ruling-record.types.ts";

export const RULINGS_FILE = "rulings.jsonl";
const EXIT = { OK: 0, REFUSED: 1, USAGE: 2 };

export function main({ argv = process.argv.slice(2), stateDir: stateDirectory = stateEntryPath(""), now = () => new Date().toISOString() }: MainOptions = {}) {
  const [on] = valuesOf(argv, "on");
  const [grace] = valuesOf(argv, "grace");
  const [at = now()] = valuesOf(argv, "at");
  const result = recordRuling({ stateDir: stateDirectory, by: valuesOf(argv, "session")[0], on: Number(on), checks: valuesOf(argv, "check"), at, ...(grace !== undefined && { grace: Number(grace) }) });
  if (!result.ok) {
    process.stderr.write(`ruling:record: REFUSED -- ${result.why}. Nothing was recorded.\n`);
    return EXIT.REFUSED;
  }
  process.stdout.write(`${result.fresh ? "RECORDED" : "ALREADY RECORDED"} ${result.id} in ${join(stateDirectory, RULINGS_FILE)}\n`);
  return EXIT.OK;
}

/**
 * @param argv the command line's arguments
 * @param name the flag's name, without the dashes
 * @returns every value of `--name=v` or `--name v`, in order
 */
function valuesOf(argv: string[], name: string): string[] {
  return argv.flatMap((argument, index) => (argument.startsWith(`--${name}=`) ? [argument.slice(name.length + 3)] : (argument === `--${name}` && argv[index + 1] !== undefined ? [argv[index + 1]] : [])));
}

/**
 * RECORD A RULING, or refuse it by name: no check, a predicate outside the vocabulary, no recorder, a grace that is not a number of minutes.
 * @param input the ruling to record, as the command line gave it
 * @param input.stateDir the host's state directory, where the record file is
 * @param input.by the session that recorded the ruling
 * @param input.on the issue the ruling is about, where the tick posts
 * @param input.checks the predicates the ruling must make true
 * @param input.at when the ruling was made, as an ISO time
 * @param input.grace minutes a failing check is given before the tick offers the ruling
 */
export function recordRuling({ stateDir: stateDirectory, by, on, checks, at, grace = DEFAULT_GRACE_MINUTES }: RecordRulingInput): RecordRulingResult {
  const why = refusalOf({ by, on, checks, at, grace });
  if (why !== null) return { ok: false, why };
  const id = `r${on}-${Date.parse(at)}`;
  if (readRulings(stateDirectory).rulings.some((r) => r.id === id)) return { ok: true, id, fresh: false };
  append(stateDirectory, { id, on, by, at, check: checks, grace });
  return { ok: true, id, fresh: true };
}

/**
 * Only ever appends: nothing is rewritten, so a half-written line costs that one line.
 * @param stateDirectory the host's state directory, where the record file is
 * @param line the record line to append, as an object
 */
function append(stateDirectory: string, line: object) {
  mkdirSync(stateDirectory, { recursive: true });
  appendFileSync(join(stateDirectory, RULINGS_FILE), `${JSON.stringify(line)}\n`);
}

/**
 * THE RULINGS, folded from the file's lines. `unreadable` is a file that exists and cannot be read as lines: the tick says so and reads nothing, never treats it as
 * "no rulings" (an unreadable record that read as empty would drop every ruling it held).
 * @param stateDirectory the host's state directory, where the record file is
 */
export function readRulings(stateDirectory: string): RulingRecord {
  const file = readRecordText(stateDirectory);
  if (file.status !== "read") return { status: file.status, rulings: [] };
  const byId: Map<string, Ruling> = new Map();
  const lines = file.text.split("\n").filter(Boolean);
  for (const line of lines) {
    if (!foldLine(byId, line)) return { status: "unreadable", rulings: [] };
  }
  return { status: "read", rulings: byId.values().toArray() };
}

function foldLine(byId: Map<string, Ruling>, line: string): boolean {
  const entry = parseLine(line);
  if (entry === null) return false;
  foldInto(byId, entry);
  return true;
}

/**
 * @param byId the rulings read so far, by id
 * @param entry one parsed line of the record
 */
function foldInto(byId: Map<string, Ruling>, entry: RecordLine) {
  if (entry.event === undefined) {
    if (!byId.has(entry.id)) byId.set(entry.id, { id: entry.id, on: entry.on, by: entry.by, at: Date.parse(entry.at), checks: entry.check, grace: entry.grace,
      resolved: false, offeredAt: null });
    return;
  }
  const ruling = byId.get(entry.id);
  if (!ruling) return;
  if (entry.event === "took-effect") ruling.resolved = true;
  else if (entry.event === "offered") ruling.offeredAt = Date.parse(entry.at);
}

/**
 * @param line one line of the record, as text
 */
function parseLine(line: string): RecordLine | null {
  try {
    const entry = JSON.parse(line);
    return isRecordLine(entry) ? entry : null;
  } catch {
    return null;
  }
}

const isRecordLine = (entry: unknown): entry is RecordLine => typeof entry === "object" && entry !== null && "id" in entry && typeof entry.id === "string";

function readRecordText(stateDirectory: string): RecordText {
  try {
    return { status: "read", text: readFileSync(join(stateDirectory, RULINGS_FILE), "utf8") };
  } catch (error) {
    return { status: thrownFields(error).code === "ENOENT" ? "none" : "unreadable" };
  }
}

function refusalOf({ by, on, checks, at, grace }: RefusalInput): string | null {
  if (!by) return "--session=<name> is required: the tick offers a ruling that has not taken effect to the session that recorded it";
  if (!Number.isSafeInteger(on) || on <= 0) return "--on=<issue number> is required: the ruling's own issue, where the tick posts";
  if (checks.length === 0) return "a ruling is a claim about state; name the state: --check=\"<predicate>\" is required";
  for (const text of checks) {
    const parsed = parseCheck(text);
    if (!parsed.ok) return parsed.why;
  }
  if (!Number.isFinite(Date.parse(at))) return `--at=${at} is not a time`;
  if (!Number.isFinite(grace) || grace < 0) return `--grace=${grace} is not a number of minutes`;
  return null;
}
