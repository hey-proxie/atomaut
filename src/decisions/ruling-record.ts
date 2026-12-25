#!/usr/bin/env node
// @ts-check
import { appendFileSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stateEntryPath } from "../host/host-config.ts";
import { attempt } from "../lib/attempt.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { DEFAULT_GRACE_MINUTES, parseCheck, settleRulings, rulingOrder } from "./ruling-check.ts";
import type { Ruling } from "./ruling-check.types.ts";
import type { MainOptions, PostFirstLineOptions, RecordRulingInput, RecordRulingResult, RecordText, RefusalInput, RulingRecord, RulingTickOptions, TickOneRulingOptions } from "./ruling-record.types.ts";

export const RULINGS_FILE = "rulings.jsonl";
const EXIT = { OK: 0, REFUSED: 1, USAGE: 2 };

/**
 * @param stateDirectory the host's state directory, where the record file is
 * @returns what the tick says when it cannot read the record: ONE sentence, for the gate and for `rulingTick`
 */
export const unreadableLine = (stateDirectory: string): string => `rulings: ${join(stateDirectory, RULINGS_FILE)} could not be read, so no ruling was checked this tick`;

/**
 * THE TICK'S RULING HALF, over a world it has already read: mark each passing ruling `took-effect`, post ONE line on the issue of each ruling that has just failed
 * past its grace (the first time only), and return the orders for the ones still failing. A refused record or an unread world is logged, never read as "no rulings".
 * `comment` throwing leaves the ruling un-marked, so the next tick tries again; the order is returned either way.
 * @param input what the tick reads and writes in this pass
 * @param input.stateDir the host's state directory, where the record file is
 * @param input.world the rows and pull requests the tick has read
 * @param input.now the time of this pass, in milliseconds
 * @param input.comment posts one line on an issue
 * @param input.log where a refusal or a failed post is said
 */
export function rulingTick({ stateDir: stateDirectory, world, now, comment, log = () => {} }: RulingTickOptions) {
  const record = readRulings(stateDirectory);
  if (record.status === "unreadable") {
    log(unreadableLine(stateDirectory));
    return [];
  }
  return settleRulings(record.rulings, world, now).flatMap((settled) => tickOneRuling({ stateDirectory, settled, now, comment, log }));
}

function tickOneRuling({ stateDirectory, settled, now, comment, log }: TickOneRulingOptions) {
  const { ruling, action, reading } = settled;
  if (action === "took-effect") append(stateDirectory, { id: ruling.id, event: "took-effect", at: new Date(now).toISOString() });
  if (action !== "offer") return [];
  if (ruling.offeredAt === null) postFirstLine({ stateDirectory, ruling, reading, now, comment, log });
  return [rulingOrder(ruling, reading, now)];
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

function readRecordText(stateDirectory: string): RecordText {
  try {
    return { status: "read", text: readFileSync(join(stateDirectory, RULINGS_FILE), "utf8") };
  } catch (error) {
    return { status: (error as any)?.code === "ENOENT" ? "none" : "unreadable" };
  }
}

function foldLine(byId: Map<string, any>, line: string): boolean {
  const entry = parseLine(line);
  if (entry === null) return false;
  foldInto(byId, entry);
  return true;
}

/**
 * @param line one line of the record, as text
 */
function parseLine(line: string): any | null {
  try {
    const entry = JSON.parse(line);
    return entry && typeof entry === "object" && typeof entry.id === "string" ? entry : null;
  } catch {
    return null;
  }
}

/**
 * @param byId the rulings read so far, by id
 * @param entry one parsed line of the record
 */
function foldInto(byId: Map<string, any>, entry: any) {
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
 * Only ever appends: nothing is rewritten, so a half-written line costs that one line.
 * @param stateDirectory the host's state directory, where the record file is
 * @param line the record line to append, as an object
 */
function append(stateDirectory: string, line: object) {
  mkdirSync(stateDirectory, { recursive: true });
  appendFileSync(join(stateDirectory, RULINGS_FILE), `${JSON.stringify(line)}\n`);
}

function postFirstLine({ stateDirectory, ruling, reading, now, comment, log }: PostFirstLineOptions) {
  const posted = attempt(() => {
    comment(ruling.on, `Ruling ${ruling.id} has not taken effect: its check still fails at ${reading.failing.length} item(s) (${reading.failing.slice(0, 5).join(", ")}${reading.failing.length > 5 ? ", ..." : ""}). `
      + `\`${ruling.by}\` has been offered it; this is posted once.`);
    append(stateDirectory, { id: ruling.id, event: "offered", at: new Date(now).toISOString() });
  });
  if (!posted.ok) log(`rulings: could not post on #${ruling.on} (${(posted.error as Error).message.split("\n", 1)[0]}); the next tick tries again`);
}

// eslint-disable-next-line unicorn/prefer-options-parameter -- src/packaging/ruling-check.test.ts calls main(argv, { stateDir }) and that test cannot be changed here
export function main(argv: string[] = process.argv.slice(2), { stateDir: stateDirectory = stateEntryPath(""), now = () => new Date().toISOString() }: MainOptions = {}) {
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

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  refuseUnknownFlags(["--session=", "--session", "--on=", "--on", "--check=", "--check", "--grace=", "--grace", "--at=", "--at"],
    { entry: import.meta.url, command: "node src/decisions/ruling-record.ts" });
  process.exitCode = main();
}
