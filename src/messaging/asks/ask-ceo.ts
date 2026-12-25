import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { pnpmCliInvocation } from "../../lib/npm-cli-executable.ts";
import type { RowRef } from "../answers.types.ts";
import { checkMessage, runCommand } from "../ledger/record.ts";
import type { Ledger, Outcome } from "../ledger/record.ts";

/** The only session a ruling is asked of: no flag, field of the text or configuration names another. Changing it is changing what the liaison may ask, and the test pins it. */
export const RECIPIENT = "ceo";
/** What `prompt:session` is told, so the order is recorded as one that asks for an answer and is exempt from the deep-queue refusal. */
const DECISION_FLAG = "--needs-decision";
/** `prompt:session`'s own exit codes, as `prompt-session.ts`'s `EXIT` names them: not imported, because importing it reads the host's declaration. */
const PROMPT_EXIT = Object.freeze({ delivered: 0, refused: 1, queued: 2 });
/** The kinds of wait whose condition is about a row and can be read: `manual` and `unreadable` say nothing that would end. */
const READABLE_WAITS = Object.freeze(["closed", "merged", "labelled", "unlabelled"]);

/** One run of `pnpm run prompt:session`. */
type Invocation = { args: string[]; input: string; cwd: string; env: Record<string, string | undefined> };
type Ran = { status: number | null; stdout: string; stderr: string; error?: Error };
/** `wait-condition.ts`'s `parseWaits`. */
type ParseWaits = (text: string) => { state: string }[];

/**
 * Returns the exit code. `parseArgs` is strict, so an argument this file does not declare is refused before anything is queued. Exit codes are `chairman:record`'s: 0 sent or queued, 2 refused (nothing was sent), 1 `prompt:session` could not be run or died.
 * @param argv the command-line arguments after the script name
 * @param deps the collaborators, each optional
 */
export function main(argv: string[], deps: Partial<Parameters<typeof runCommand>[0]["deps"]> & { parseWaits?: ParseWaits; run?: (invocation: Invocation) => Ran; } = {}): Promise<number> {
  return runCommand({
    name: "chairman:ask-ceo", argv, deps,
    perform: async ({ row, ref, text, ledger }) => createAsker({
      ledger, parseWaits: deps.parseWaits ?? await gateParser(), run: deps.run ?? runPnpm,
      cwd: deps.root ?? process.cwd(), env: deps.env ?? process.env,
    }).ask({ row, ref, text }),
  });
}

/** The gate's own parser: imported when asked, as `correct.mjs` does the vocabulary, so this file loads outside a configured host */
async function gateParser(): Promise<ParseWaits> {
  return (await import("../../holds/wait-condition.ts")).parseWaits;
}

/**
 * `pnpm run prompt:session` in the project's checkout, with the caller's environment so the sender is the caller's workspace.
 *   pnpm is reached through `pnpmCliInvocation` and never spawned by name (`pnpm.cmd` on Windows is refused by CVE-2024-27980; `no-npm-spawn.test.ts` holds the tree to it). The helper throws when
 *   it finds no pnpm, and that is a value here, `error`, so the outcome is `failed` and says nothing was sent.
 * @param invocation the command to run, with its input, directory and environment
 */
function runPnpm(invocation: Invocation): Ran {
  try {
    return spawnPnpm(invocation);
  } catch (cause) {
    return { status: null, stdout: "", stderr: "", error: cause instanceof Error ? cause : new Error(String(cause)) };
  }
}

function spawnPnpm({ args, input, cwd, env }: Invocation): Ran {
  const pnpm = pnpmCliInvocation(args);
  const { status, stdout, stderr, error } = spawnSync(pnpm.command, pnpm.args, { input, cwd, env, encoding: "utf8" });
  return { status, stdout, stderr, ...(error ? { error } : {}) };
}

/**
 * `run` is the command's one effect; a test passes one that records what it was given. The order is sent by running `prompt:session` as a command and not by importing its queue, so it takes that command's refusals and its sender.
 * The `--message` ref must be an accepted inbound line, since the liaison asks because the chairman said something, and a ref the ledger does not hold is a question about nothing. The question's words are the liaison's, so they are not hashed against the chairman's.
 * @param need what the asker is built from
 * @param need.ledger the ledger the ref is checked against
 * @param need.parseWaits the gate's own parser of waits
 * @param need.run runs one invocation of `prompt:session`
 * @param need.cwd the checkout the command runs in
 * @param need.env the environment the command runs with
 */
export function createAsker({ ledger, parseWaits, run, cwd, env }: { ledger: Ledger; parseWaits: ParseWaits; run: (invocation: Invocation) => Ran; cwd: string; env: Record<string, string | undefined>; }) {
  return {
    async ask({ row, ref, text }: { row: RowRef; ref: string; text: string; }): Promise<Outcome> {
      const checked = checkMessage(ledger.read(), { ref, text: null, unverified: "accept" });
      if (!checked.ok) return { outcome: "refused", say: checked.why };
      if (text.trim() === "") return { outcome: "refused", say: "no question was given on stdin; nothing was sent" };
      if (!namesWhatClearsIt(text, parseWaits)) return namesNothingThatClears(row);
      const args = ["run", "prompt:session", "--", RECIPIENT, DECISION_FLAG];
      return outcomeOf(run({ args, input: orderText({ ref, row, text, from: checked.from }), cwd, env }));
    },
  };
}

function namesNothingThatClears(row: RowRef): Outcome {
  return { outcome: "refused", say: `the question names nothing that clears it, so nothing was sent: add a \`Waiting-for:\` line the gate reads (e.g. \`Waiting-for: unlabelled <the answer label> #${row.number}\`, the label coming off the row being the answer)` };
}

/**
 * Does the text carry a `Waiting-for:` line the gate reads as a condition on a row. A ruling asked as prose stalls, because nothing in the org reads prose, so the condition is data. The grammar is the gate's own, so a text that passes here is one `org-health` would not flag.
 * @param text the question as the liaison wrote it
 * @param parseWaits the gate's own parser of waits
 */
export function namesWhatClearsIt(text: string, parseWaits: ParseWaits): boolean {
  return parseWaits(text).some((wait: { state: string; }) => READABLE_WAITS.includes(wait.state));
}

/**
 * The question, with the liaison named as its author and the row and message it is about in front; `from` is the identity an event's message came from. The first line names the liaison, so the sender does not depend on the workspace alone.
 * @param need what the order is written from
 * @param need.ref the message the question answers
 * @param need.row the row the question is about
 * @param need.text the liaison's question
 * @param need.from the identity the message came from, for an event only
 */
export function orderText({ ref, row, text, from = null }: { ref: string; row: RowRef; text: string; from?: string | null; }): string {
  const message = from === null ? `the chairman's Telegram message ${ref}` : `message ${ref} from ${from} (speaker not verified)`;
  return [
    `Asked of you by the liaison, for a ruling; not from a session and not written by the chairman. It follows ${message}.`,
    `Row: ${row.repo}#${row.number}`,
    "",
    text.trim(),
  ].join("\n");
}

/**
 * What `prompt:session` did, in its own words: a refusal is not paraphrased, and exit 2 is a success. Exit 2 is queued, not a failure, and is never retried: a retry is a second copy, and for a standing seat it wipes the work the first interrupted.
 * @param ran what the command printed and returned
 */
function outcomeOf(ran: Ran): Outcome {
  const said = (ran.stderr + ran.stdout).trim();
  if (ran.error !== undefined || ran.status === null) return { outcome: "failed", say: `could not run prompt:session (${ran.error?.message ?? "it was killed"}); nothing is known to have been sent, so do not assume it was` };
  if (ran.status === PROMPT_EXIT.queued) return { outcome: "done", say: `queued for ${RECIPIENT} (prompt:session exit 2 is QUEUED, not a failure; do not retry): ${said}` };
  if (ran.status === PROMPT_EXIT.delivered) return { outcome: "done", say: `delivered to ${RECIPIENT}: ${said}` };
  return { outcome: "refused", say: `prompt:session refused it, and nothing was sent: ${said}` };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
