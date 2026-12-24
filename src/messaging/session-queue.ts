import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { classifyText, VERDICT } from "./classify.ts";
import { hostFilePath } from "../install/paths.ts";
import { hostMessagingConfig, MessagingConfigRefusal, messagingOffPlace, messagingSiteOf } from "./config.ts";
import { createLedger, describeError } from "./ledger/ledger.ts";
import { checkMessage } from "./ledger/record.ts";
import { defaultLedgerPath } from "./ledger/state.ts";

export const EXIT = Object.freeze({ ok: 0, failed: 1, refused: 2 });
export const QUEUE_FILE = "chairman-session-queue.jsonl";
/** The ledger's direction for what happens to an ask, and for a read of the queue. */
export const QUEUE_DIRECTION = "queue";
/** The closed schema of an ask, in the order it is written. Pinned by the test: a field added here is a field the chairman's session has not been told about. */
export const ASK_FIELDS = Object.freeze(["id", "askedAt", "approvedByMessage", "what", "why", "resultWanted"]);
/** The step `answers.ts` writes for a "Do it for me" press. */
export const FORME_STEP = "forme";
const FILE_MODE = 0o600;
const GROUP_AND_OTHER = 0o077;
const ID_BYTES = 3;
const MAX_FIELD = 1000;
const TEXT_FIELDS = Object.freeze(["what", "why", "resultWanted"]);

export type Ask = { id: string; askedAt: string; approvedByMessage: string; what: string; why: string; resultWanted: string };

const DEFAULT_DEPS = () => ({
  root: process.cwd(), env: process.env as Record<string, string | undefined>, home: homedir(), now: Date.now, stdin: readStdin,
  out: (line: string) => console.log(line), err: (line: string) => console.error(line),
});

/** What is on stdin; "" for a terminal, which would otherwise hang waiting for a person. */
async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

/** Thrown for a command that cannot start (usage, config): none of those mends itself by retrying. */
class Refusal extends Error {}

const USAGE = "usage: chairman:queue add --message=<ref> --what=... --why=... --result-wanted=... | list | take <id> | done <id> --result=<one line> [--hand-fix] | status";

/**
 * Only `add` needs messaging switched on: it is the org's side. The chairman's session runs the rest on the same host and needs no declaration.
 * Returns the exit code.
 * @param argv the command-line arguments after the script's name
 * @param deps overrides for the defaults: working directory, environment, home, clock, stdin and the two output lines
 */
export async function main(argv: string[], deps: Partial<ReturnType<typeof DEFAULT_DEPS>> = {}): Promise<number> {
  const resolved = { ...DEFAULT_DEPS(), ...deps };
  try {
    return await runVerb(argv, resolved);
  } catch (error) {
    return reportError(error, resolved.err);
  }
}

const OPTIONS = {
  message: { type: "string" }, what: { type: "string" }, why: { type: "string" }, "result-wanted": { type: "string" }, result: { type: "string" }, "hand-fix": { type: "boolean" },
} as const;

async function runVerb(argv: string[], { root, env, home, now, stdin, out, err }: ReturnType<typeof DEFAULT_DEPS>): Promise<number> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS });
  const [verb = "", ...rest] = positionals;
  const site = messagingSiteOf({ cwd: root, hostPath: hostFilePath(env, home) });
  if (verb === "add" && !hostMessagingConfig({ ...site, home }).enabled) throw new Refusal(`messaging is OFF (${messagingOffPlace(site)}); nothing was written`);
  const queue = createSessionQueue({ path: defaultQueuePath(home), ledger: createLedger({ path: defaultLedgerPath(home), now }), now });
  const { lines, code } = await perform(queue, { verb, positionals: rest, values, stdin });
  for (const line of lines) (code === EXIT.ok ? out : err)(code === EXIT.ok ? line : `chairman:queue: ${line}`);
  return code;
}

function reportError(error: unknown, err: (line: string) => void): number {
  if (!(error instanceof Error)) throw error;
  err(`chairman:queue: ${error instanceof MessagingConfigRefusal ? "MALFORMED -- " : ""}${describeError(error)}`);
  return exitCodeFor(error);
}

/**
 * Asks are written here and never run: some acts need a credential the org agent must never be given, so the chairman's session reads this queue and acts.
 * An agent with a shell can append to the ledger or the queue with no check at all, so an ask is detectable against his chat and never impossible.
 * @param options the queue file, the ledger it reads and writes, the clock and the id maker
 * @param options.path the queue file
 * @param options.ledger the delivery ledger, to append to and read back
 * @param options.now the clock, in milliseconds
 * @param options.newId makes the id of a new ask
 * @param options.ledger.append adds one entry to the delivery ledger
 * @param options.ledger.read returns every line of the delivery ledger
 */
export function createSessionQueue({ path, ledger, now, newId = () => `q-${randomBytes(ID_BYTES).toString("hex")}` }: { path: string; ledger: { append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[]; }; now: () => number; newId?: () => string; }) {
  const desk = { path, ledger, now, newId };
  return {
    add: (entry: NewAsk): Reply => addAsk(desk, entry),
    list: (): string[] => listOpen(desk),
    take: (id: string): Reply => takeAsk(desk, id),
    done: (closing: Closing): Reply => closeAsk(desk, closing),
    status: (): string => statusLine({ asks: readAsks(path), lines: ledger.read() }),
  };
}

type Desk = { path: string; ledger: { append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[]; }; now: () => number; newId: () => string; };
type Reply = { outcome: "done" | "refused"; say: string; };
type NewAsk = { ref: string; words: string | null; what: string; why: string; resultWanted: string; };
type Closing = { id: string; result: string; handFix: boolean; };

function addAsk({ path, ledger, now, newId }: Desk, { ref, words, ...fields }: NewAsk): Reply {
  const mode = modeProblem(path);
  if (mode !== null) return { outcome: "refused", say: mode };
  const refusal = refusalOf({ lines: ledger.read(), asks: readAsks(path), fields, ref, words });
  if (refusal !== null) return { outcome: "refused", say: refusal };
  const ask = { id: newId(), askedAt: new Date(now()).toISOString(), approvedByMessage: ref, what: fields.what, why: fields.why, resultWanted: fields.resultWanted };
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  appendFileSync(path, `${JSON.stringify(ask)}\n`, { mode: FILE_MODE });
  chmodSync(path, FILE_MODE);
  return { outcome: "done", say: `queued ${ask.id} for the chairman's session. Nothing here acts on it; his session reads it.` };
}

function listOpen({ path, ledger }: Desk): string[] {
  ledger.append({ direction: QUEUE_DIRECTION, op: "read", via: "list" });
  const seen = outcomes(ledger.read());
  const open = readAsks(path).filter((ask) => (seen.get(ask.id)?.done ?? null) === null);
  return open.length === 0 ? ["nothing is open"] : open.map((ask) => `${ask.id}\t${seen.get(ask.id)?.taken ? "taken" : "open"}\t${ask.askedAt}\tapproved by message ${ask.approvedByMessage}\twhat: ${ask.what}\twhy: ${ask.why}\tresult wanted: ${ask.resultWanted}`);
}

function takeAsk(desk: Desk, id: string): Reply {
  desk.ledger.append({ direction: QUEUE_DIRECTION, op: "read", via: "take" });
  const found = findAsk(desk, id);
  if (found === null) return { outcome: "refused", say: `no ask ${id} is in the queue` };
  if (found.done !== null) return { outcome: "refused", say: `${id} is already done` };
  if (found.taken) return { outcome: "done", say: `${id} was already taken. Nothing was written.` };
  desk.ledger.append({ direction: QUEUE_DIRECTION, op: "take", id });
  return { outcome: "done", say: `took ${id}.` };
}

function findAsk({ path, ledger }: Desk, id: string): { ask: Ask; taken: boolean; done: Record<string, any> | null; } | null {
  const ask = readAsks(path).find((candidate) => candidate.id === id);
  return ask === undefined ? null : { ask, ...(outcomes(ledger.read()).get(id) ?? { taken: false, done: null }) };
}

function closeAsk(desk: Desk, { id, result, handFix }: Closing): Reply {
  const found = findAsk(desk, id);
  if (found === null) return { outcome: "refused", say: `no ask ${id} is in the queue` };
  if (found.done !== null) return { outcome: "refused", say: `${id} is already done` };
  if (result.trim() === "" || result.includes("\n")) return { outcome: "refused", say: "--result is one line saying what happened" };
  const secret = secretProblem(result);
  if (secret !== null) return { outcome: "refused", say: `--result: ${secret}` };
  desk.ledger.append({ direction: QUEUE_DIRECTION, op: "done", id, result, handFix });
  return { outcome: "done", say: `${id} done${handFix ? " (a hand-fix, counted in the measure)" : ""}. The liaison tells the chairman.` };
}

/**
 * What has happened to each ask, folded from the ledger. Take and done are ledger lines with no key, so the notification fold never reads them, and the queue file is never rewritten while the chairman's session reads it.
 * @param lines the ledger lines, queue lines among them
 */
function outcomes(lines: Record<string, any>[]): Map<string, { taken: boolean; done: Record<string, any> | null; }> {
  const folded = new Map();
  for (const line of lines.filter((candidate) => candidate.direction === QUEUE_DIRECTION && typeof candidate.id === "string")) {
    const state = folded.get(line.id) ?? { taken: false, done: null };
    folded.set(line.id, stateAfter(state, line));
  }
  return folded;
}

function stateAfter(state: { taken: boolean; done: Record<string, any> | null; }, line: Record<string, any>): { taken: boolean; done: Record<string, any> | null; } {
  return { taken: state.taken || line.op === "take", done: line.op === "done" ? line : state.done };
}

/**
 * The liaison's status line. It never says the session is up, because that is not observable: it says what the file and the ledger show.
 * @param input the asks and the ledger lines the status is read from
 * @param input.asks every ask in the queue file
 * @param input.lines the delivery ledger lines
 */
export function statusLine({ asks, lines }: { asks: Ask[]; lines: Record<string, any>[]; }): string {
  const seen = outcomes(lines);
  const open = asks.filter((ask) => (seen.get(ask.id)?.done ?? null) === null);
  const read = lastRead(lines);
  const count = `${open.length} open`;
  if (read === null) return `${count}; the chairman's session has never read the queue`;
  return open.some((ask) => Date.parse(ask.askedAt) > Date.parse(read)) ? `${count}; not read since ${read}` : `${count}; last read ${read}`;
}

/**
 * When the chairman's session last ran `list` or `take`, or null if it never has.
 * @param lines the delivery ledger lines
 */
export function lastRead(lines: Record<string, any>[]): string | null {
  const reads = lines.filter((line) => line.direction === QUEUE_DIRECTION && line.op === "read");
  return reads.length === 0 ? null : reads[reads.length - 1].ts;
}

/**
 * The field's refusal, or null when its text is one the classifier would pass on as not a secret. Only a secret verdict refuses here: the classifier's deletion and spending verdicts are about what the chat may pass on, and the chairman's own session may do either with his OK.
 * @param text the text of one field
 */
function secretProblem(text: string): string | null {
  const verdict = classifyText(text);
  return verdict.verdict === VERDICT.drop || verdict.verdict === VERDICT.withhold ? "it holds something shaped like a credential, so nothing was written; ask without it" : null;
}

/**
 * Why the ask is refused, or null. A ref that already has an ask is refused, so one OK cannot be replayed into a second ask.
 * @param input what the ask is checked against
 * @param input.lines the delivery ledger lines
 * @param input.asks the asks already in the queue file
 * @param input.fields the ask's what, why and result-wanted text
 * @param input.ref the message ref of the chairman's OK
 * @param input.words the chairman's own words from stdin, or null
 */
function refusalOf({ lines, asks, fields, ref, words }: { lines: Record<string, any>[]; asks: Ask[]; fields: Record<string, string>; ref: string; words: string | null; }): string | null {
  for (const name of TEXT_FIELDS) {
    const problem = fieldProblem(name, fields[name]);
    if (problem !== null) return problem;
  }
  const approval = verifyApproval(lines, { ref, words });
  if (!approval.ok) return approval.why;
  return asks.some((ask) => ask.approvedByMessage === ref) ? `message ${ref} already has an ask: one OK is one ask, so ask the chairman again` : null;
}

function fieldProblem(name: string, value: string): string | null {
  if (typeof value !== "string" || value.trim() === "") return `--${name === "resultWanted" ? "result-wanted" : name} is required`;
  if (value.length > MAX_FIELD) return `--${name} is over ${MAX_FIELD} characters; one line says what, why and what result is wanted`;
  const secret = secretProblem(value);
  return secret === null ? null : `--${name}: ${secret}`;
}

/**
 * Is `ref` the chairman's OK? A press is a ledger line; a message needs his words. A press is not an answer, so it leaves the row's label alone.
 * @param lines the delivery ledger lines
 * @param check the OK being checked
 * @param check.ref the message ref the OK names
 * @param check.words the chairman's own words from stdin, or null
 */
export function verifyApproval(lines: Record<string, any>[], { ref, words }: { ref: string; words: string | null; }): { ok: true; } | { ok: false; why: string; } {
  const hasButtonAnswer = lines.some((line) => line.direction === "answer" && line.step === FORME_STEP && line.via === "button" && line.messageRef === ref);
  if (hasButtonAnswer) return { ok: true };
  return checkMessage(lines, { ref, text: words ?? "" });
}

/** Why the file, or the directory it sits in, is not private to its owner, or null: a queue anyone can read is not the chairman's. A loose directory is refused and not repaired: it is shared with the ledger and is not this module's to re-mode.
 * @param path the queue file
 */
function modeProblem(path: string): string | null {
  const directory = dirname(path);
  if (existsSync(directory)) {
    const mode = statSync(directory).mode & 0o777;
    if ((mode & GROUP_AND_OTHER) !== 0) return `${directory} has mode ${mode.toString(8)}, not 700, so nothing was written`;
  }
  if (!existsSync(path)) return null;
  const mode = statSync(path).mode & 0o777;
  return (mode & GROUP_AND_OTHER) === 0 ? null : `${path} has mode ${mode.toString(8)}, not 600, so nothing was written`;
}

/**
 * Every ask, oldest first; none when there is no file. A line that is not an ask is a refusal and not a skip: a queue read past its own damage lies.
 * @param path the queue file
 */
export function readAsks(path: string): Ask[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").flatMap((text, index) => (text.trim() === "" ? [] : [askFrom(text, `queue ${path}: line ${index + 1}`)]));
}

function askFrom(text: string, where: string): Ask {
  const parsed = jsonFrom(text, where);
  if (!isAsk(parsed)) throw new Error(`${where} is not exactly ${ASK_FIELDS.join(", ")}`);
  return parsed;
}

function jsonFrom(text: string, where: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new Error(`${where} is not JSON`, { cause });
  }
}

/**
 * Whether a parsed line is exactly the closed schema, every field a string.
 * @param line the parsed JSON value to test
 */
function isAsk(line: unknown): line is Ask {
  if (line === null || typeof line !== "object") return false;
  const keys = Object.keys(line);
  return keys.length === ASK_FIELDS.length && ASK_FIELDS.every((field) => keys.includes(field) && typeof (line as Record<string, unknown>)[field] === "string");
}

async function perform(queue: ReturnType<typeof createSessionQueue>, { verb, positionals, values, stdin }: { verb: string; positionals: string[]; values: Record<string, any>; stdin: () => Promise<string>; }): Promise<{ lines: string[]; code: number; }> {
  const one = (outcome: { outcome: string; say: string; }) => ({ lines: [outcome.say], code: outcome.outcome === "refused" ? EXIT.refused : EXIT.ok });
  if (verb === "list") return { lines: queue.list(), code: EXIT.ok };
  if (verb === "status") return { lines: [queue.status()], code: EXIT.ok };
  if (verb === "take") return one(queue.take(expectArguments(positionals, 1)[0]));
  if (verb === "done") return one(queue.done({ id: expectArguments(positionals, 1)[0], result: values.result ?? "", handFix: values["hand-fix"] === true }));
  if (verb !== "add") throw new Refusal(USAGE);
  expectArguments(positionals, 0);
  if (typeof values.message !== "string" || values.message === "") throw new Refusal("--message=<the chairman's OK: a message ref> is required");
  return one(queue.add({ ref: values.message, words: await stdin(), what: values.what ?? "", why: values.why ?? "", resultWanted: values["result-wanted"] ?? "" }));
}

function expectArguments(positionals: string[], count: number): string[] {
  if (positionals.length !== count) throw new Refusal(USAGE);
  return positionals;
}

function exitCodeFor(error: Error): number {
  const isUsage = (error as any).code?.startsWith?.("ERR_PARSE_ARGS") === true;
  return isUsage || error instanceof Refusal || error instanceof MessagingConfigRefusal ? EXIT.refused : EXIT.failed;
}

/**
 * Where the queue lives: beside the delivery log, in the same 0700 directory. No directory a credential lives in is named here.
 * @param home the home directory the queue is under
 */
export function defaultQueuePath(home: string): string {
  return join(home, ".local", "state", "atomaut", "messaging", QUEUE_FILE);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
