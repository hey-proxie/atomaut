import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { hostFilePath } from "../../install/paths.ts";
import { hostMessagingConfig, MessagingConfigRefusal, messagingOffPlace, messagingSiteOf } from "../config.ts";
import { createGithubWriter } from "../replies/github-writer.ts";
import type { GithubWriter, RowRef } from "../answers.types.ts";
import { createLedger, describeError } from "./ledger.ts";
import { requestKey } from "../sources/requests.ts";
import { accountIsDeclared, defaultLedgerPath, trackerRepo } from "./state.ts";

/**
 * Exit 0 is recorded or already recorded, 2 is refused with nothing written, and 1 is a GitHub write that failed: calling again resumes.
 */
export const EXIT = Object.freeze({ ok: 0, failed: 1, refused: 2 });
const FAILED_STEP = "failed";
const RECORD_DIRECTION = "record";

export type Ledger = { append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[] };
/** `say` is what the command prints. */
export type Outcome = { outcome: "done" | "already" | "refused" | "failed"; say: string };
/** One verb on one row for one message of the chairman's. */
export type Job = { direction: string; request: string; ref: string; extra?: Record<string, unknown> };

const sha256Of = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** What a caller may leave out. A spread and not parameter defaults, as `reply-cli.ts` does. */
const DEFAULT_DEPS = () => ({
  root: process.cwd(), env: process.env as Record<string, string | undefined>, home: homedir(), now: Date.now,
  stdin: readStdin, github: undefined as GithubWriter | undefined,
  out: (line: string) => console.log(line), err: (line: string) => console.error(line),
});

/** What is on stdin; "" for a terminal, which would otherwise hang waiting for a person. */
async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

/** Thrown for a command that cannot start (usage, config, no account): none of those mends itself by retrying. */
class Refusal extends Error {}

/**
 * Returns the exit code.
 * @param argv the arguments after the script
 * @param deps what the run reads from and writes to, over the defaults
 */
export function main(argv: string[], deps: Partial<ReturnType<typeof DEFAULT_DEPS>> = {}): Promise<number> {
  return runCommand({
    name: "chairman:record", argv, deps,
    perform: ({ row, ref, text, ledger, github }) => createRecorder({ ledger, github }).record({ row, ref, text }),
  });
}

/**
 * The plumbing both commands share: arguments, the project's configuration, the declared GitHub account, the ledger, and the exit code of what `perform` says.
 * Messaging being OFF is a refusal here and not a silent success, as `chairman:reply`'s: a caller believes it is recording something.
 * `options` are the flags beyond `--row` and `--message`. Returns the exit code.
 * @param command the command's name, arguments, flags, dependencies and what it performs
 * @param command.name the name the outcome is reported under
 * @param command.argv the arguments after the script
 * @param command.options the flags beyond `--row` and `--message`
 * @param command.deps what the run reads from and writes to, over the defaults
 * @param command.perform the work, given the row, message ref, words, ledger and GitHub writer, which says the outcome
 */
export async function runCommand({ name, argv, options = {}, deps = {}, perform }: {
        name: string; argv: string[]; options?: Record<string, { type: "string"; }>; deps?: Partial<ReturnType<typeof DEFAULT_DEPS>>;
        perform: (job: { values: Record<string, any>; row: RowRef; ref: string; text: string; ledger: Ledger; github: GithubWriter; }) => Promise<Outcome>;
    }): Promise<number> {
  const resolved = { ...DEFAULT_DEPS(), ...deps };
  try {
    return await performAndSay({ name, argv, options, perform }, resolved);
  } catch (error) {
    return reportFailure(error, { name, err: resolved.err });
  }
}

type Command = Omit<Parameters<typeof runCommand>[0], "deps" | "options"> & { options: Record<string, { type: "string"; }>; };
type CommandDeps = ReturnType<typeof DEFAULT_DEPS>;

/** Reads the arguments of `command`, performs it on the host `deps` describe, says its outcome and returns its exit code. */
async function performAndSay(command: Command, deps: CommandDeps): Promise<number> {
  const { home, now, stdin, github, out, err } = deps;
  const { values, ref, row } = readCommandLine(command, deps);
  const ledger = createLedger({ path: defaultLedgerPath(home), now });
  const outcome = await command.perform({ values, row, ref, text: await stdin(), ledger, github: github ?? createGithubWriter() });
  (outcome.outcome === "done" || outcome.outcome === "already" ? out : err)(`${command.name}: ${outcome.say}`);
  return { done: EXIT.ok, already: EXIT.ok, refused: EXIT.refused, failed: EXIT.failed }[outcome.outcome];
}

/** The flags of `command`, with the message ref and the row they name; refuses a host, as `deps` describe it, that cannot record. */
function readCommandLine(command: Command, deps: CommandDeps) {
  const { argv, options } = command;
  const { root, env, home } = deps;
  const site = messagingSiteOf({ cwd: root, hostPath: hostFilePath(env, home) });
  const { values } = parseArgs({ args: argv, options: { row: { type: "string" }, message: { type: "string" }, ...options } });
  if (typeof values.message !== "string" || values.message === "") throw new Refusal("--message=<the chairman's message ref> is required");
  if (!hostMessagingConfig({ ...site, home }).enabled) throw new Refusal(`messaging is OFF (${messagingOffPlace(site)}); nothing was written`);
  if (site.ticketOnly) throw new Refusal("a ticket-only host has no tracker rows to record on; nothing was written");
  if (!accountIsDeclared(env)) throw new Refusal("no GitHub account is declared (GH_CONFIG_DIR, or an agent workspace); refusing to write as whoever `gh` last logged in as (#1967)");
  return { values, ref: values.message, row: rowFrom(values.row, trackerRepo(site.root)) };
}

/** The line for `error`, on the stream and under the command name `to` gives, and its exit code; what is not an `Error` is thrown on. */
function reportFailure(error: unknown, to: { name: string; err: (line: string) => void; }): number {
  if (!(error instanceof Error)) throw error;
  to.err(`${to.name}: ${error instanceof MessagingConfigRefusal ? "MALFORMED -- " : ""}${describeError(error)}`);
  return exitCodeFor(error);
}

function rowFrom(value: string | undefined, repo: string): RowRef {
  if (!/^[1-9]\d*$/.test(value ?? "")) throw new Refusal("--row=<number of a row in the tracker> is required");
  return { repo, number: Number(value) };
}

function exitCodeFor(error: Error): number {
  const isUsage = (error as any).code?.startsWith?.("ERR_PARSE_ARGS") === true;
  return isUsage || error instanceof Refusal || error instanceof MessagingConfigRefusal ? EXIT.refused : EXIT.failed;
}

/**
 * An agent with a shell can still write any comment with `gh`, so a recorded answer is DETECTABLE against the chairman's own chat, not impossible to write.
 * `record` never throws for a refusal or a failed write: both are values.
 * @param options the ledger the steps are recorded in and the GitHub writer
 * @param options.ledger the ledger each step is recorded in
 * @param options.github the GitHub writer that writes the comment
 */
export function createRecorder({ ledger, github }: { ledger: Ledger; github: GithubWriter; }) {
  return {
    record(message: ChairmanMessage): Promise<Outcome> {
      return recordOnRow({ ledger, github }, message);
    },
  };
}

type ChairmanMessage = { row: RowRef; ref: string; text: string; };

async function recordOnRow({ ledger, github }: { ledger: Ledger; github: GithubWriter; }, { row, ref, text }: ChairmanMessage): Promise<Outcome> {
  const checked = checkMessage(ledger.read(), { ref, text });
  if (!checked.ok) return { outcome: "refused", say: checked.why };
  const job = { direction: RECORD_DIRECTION, request: requestKey(row.repo, row.number), ref };
  const done = stepsDone(ledger.read(), job);
  if (done.size > 0) return alreadyDone({ row, verb: "Recorded" });
  const read = await readRowOrRefuse(github, row);
  if ("refusal" in read) return { outcome: "refused", say: read.refusal };
  const body = recordComment({ ref, at: checked.at, words: checked.words as string });
  const step = await carryOut({ ledger, job, steps: [["comment", () => github.comment(row, body)]], done });
  return finished({ row, step, verb: "Recorded" });
}

/**
 * Is `ref` a message the ledger took in, and (when `text` is given) are those its words? Every refusal says which, so the liaison is told what to mend.
 * `text` null: the words are not the chairman's (a brief), so only the ref is checked.
 * A message heard from a provider's identity (`from`) is refused unless `unverified` says to accept it: nobody checked who spoke, so it cannot stand for
 * the chairman's approval or be recorded as his words.
 * @param lines the ledger lines
 * @param input what is checked: the ref, the words and whether an unverified sender is accepted
 * @param input.ref the chairman's message ref
 * @param input.text the words as he wrote them, or null when they are not his
 * @param input.unverified "accept" to take a message heard from a provider's identity
 */
export function checkMessage(lines: Record<string, any>[], { ref, text, unverified }: { ref: string; text: string | null; unverified?: "accept"; }): { ok: true; at: string; words: string | null; from: string | null; } | { ok: false; why: string; } {
  const converse = lines.find((line) => line.direction === "in" && line.origin === "converse" && line.messageRef === ref);
  if (converse === undefined) return { ok: false, why: `no message from the chairman with ref ${ref} is in the ledger, so nothing can be recorded from it` };
  const from = typeof converse.from === "string" ? converse.from : null;
  if (from !== null && unverified !== "accept") return { ok: false, why: `message ${ref} was heard from ${from} and nobody verified who spoke, so it cannot stand for the chairman's word; ask him to say it in a message that verifies him` };
  if (text === null) return { ok: true, at: converse.ts, words: null, from };
  if (text.trim() === "") return { ok: false, why: `no words were given on stdin: pass message ${ref} exactly as the chairman wrote it` };
  const receipt = lines.find((line) => line.direction === "in" && line.origin === undefined && line.updateId === converse.updateId && line.kind === "message" && line.from === converse.from);
  if (typeof receipt?.sha256 !== "string") return { ok: false, why: `the ledger holds no hash of message ${ref} (it may have been withheld as a secret), so its words cannot be checked` };
  const words = wordsHashing(text, receipt.sha256);
  return words === null ? { ok: false, why: `the text given is not the words of message ${ref} (its hash differs from the ledger's), so it was not recorded` } : { ok: true, at: converse.ts, words, from };
}

/**
 * The words as the chairman wrote them: stdin gains a newline from `echo` and loses nothing else, so the text, without its last line break, and trimmed are each tried
 * against the receipt's hash. Whichever matches is what is quoted. `wanted` is the receipt's sha256.
 * @param text the words given on stdin
 * @param wanted the hash to match: the receipt's sha256
 */
function wordsHashing(text: string, wanted: string): string | null {
  return [text, text.replace(/\r?\n$/, ""), text.trim()].find((candidate) => candidate !== "" && sha256Of(candidate) === wanted) ?? null;
}

/**
 * The steps this verb on this row for this message has already done.
 * @param lines the ledger lines
 * @param job the verb, row and message the steps are for
 * @param job.direction the verb's direction in the ledger
 * @param job.request the row's request key
 * @param job.ref the chairman's message ref
 */
export function stepsDone(lines: Record<string, any>[], { direction, request, ref }: Job): Set<string> {
  const mine = lines.filter((line) => line.direction === direction && line.request === request && line.messageRef === ref && line.step !== FAILED_STEP);
  return new Set(mine.map((line) => line.step));
}

/**
 * Does the steps `done` lacks, each recorded the moment it succeeds. A GitHub failure is recorded and returned, never thrown: the next call resumes from the last
 * recorded step, so the write before it is not made twice. Returns the step that failed, or null.
 * Each line has no `key`, so `foldLedger` never takes it for a notification.
 * @param options what to write, and what is already written
 * @param options.ledger the ledger each step is recorded in
 * @param options.job the verb, row and message the steps are for
 * @param options.steps each step's name and its write
 * @param options.done the steps already recorded
 */
export async function carryOut({ ledger, job, steps, done }: { ledger: Ledger; job: Job; steps: [string, () => Promise<void>][]; done: Set<string>; }): Promise<string | null> {
  for (const [step, write] of steps.filter(([name]) => !done.has(name))) {
    try {
      await write();
    } catch (error) {
      ledger.append({ ...stepEntry(job, { step: FAILED_STEP, failedStep: step }), error: describeError(error) });
      return step;
    }
    ledger.append(stepEntry(job, { step }));
  }
  return null;
}

function stepEntry({ direction, request, ref, extra = {} }: Job, fields: { step: string; failedStep?: string; }) {
  return { direction, request, messageRef: ref, ...fields, ...extra };
}

/**
 * The row as it is NOW, or why it cannot be read: a wrong number must not receive a comment.
 * @param github the GitHub writer that reads the row
 * @param row the row to read
 */
export async function readRowOrRefuse(github: GithubWriter, row: RowRef): Promise<{ labels: string[]; } | { refusal: string; }> {
  try {
    return await github.readRow(row);
  } catch (error) {
    return { refusal: `could not read ${row.repo}#${row.number} (${describeError(error)}), so nothing was written` };
  }
}

/**
 * The outcome of a `carryOut`.
 * @param options what the steps ended on
 * @param options.row the row written to
 * @param options.step the step that failed, or null when all succeeded
 * @param options.verb the verb the success says, such as "Recorded"
 */
export function finished({ row, step, verb }: { row: RowRef; step: string | null; verb: string; }): Outcome {
  const name = `${row.repo}#${row.number}`;
  return step === null
    ? { outcome: "done", say: `${verb} on ${name}.` }
    : { outcome: "failed", say: `could not finish writing to ${name} (at ${step}). Call again to retry; nothing is written twice.` };
}

export function alreadyDone({ row, verb }: { row: RowRef; verb: string; }): Outcome {
  return { outcome: "already", say: `${verb} on ${row.repo}#${row.number} already. Nothing was written.` };
}

/**
 * The comment `chairman:record` writes: the attribution line, when and where he said it, then his words quoted.
 * @param options the comment's contents
 * @param options.ref the chairman's message ref
 * @param options.at when he said it, as the ledger has it
 * @param options.words his words, as he wrote them
 */
export function recordComment({ ref, at, words }: { ref: string; at: string; words: string; }): string {
  return [attribution("Recorded", ref), "", `Telegram message ${ref}, ${at}, as the chairman wrote it:`, "", quoted(words)].join("\n");
}

/**
 * The text as a blockquote that no parser reads as a line of its own or as an HTML comment.
 * Row comments are read by line-anchored parsers and by a regex for the chairman-options HTML comment, which is why the words are quoted and never pasted; answers.ts has the same function but does not export it.
 * @param text the words to quote
 */
export function quoted(text: string): string {
  const inert = text.replaceAll("<!--", "&lt;!--").replaceAll("-->", "--&gt;");
  return inert.split(/\r?\n/).map((line) => `> ${line}`).join("\n");
}

/**
 * The first line of every comment this file's commands write; `verb` is capitalised, past tense.
 * This command can vouch for nothing but a ledger line, so its comment says the liaison recorded it and the chairman did not write it.
 * @param verb the action, capitalised and in the past tense
 * @param ref the chairman's message ref
 */
export function attribution(verb: string, ref: string): string {
  return `${verb} by liaison from the chairman's message ${ref}; not written by the chairman`;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
