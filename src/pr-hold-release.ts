/**
 * Split out of `src/pr-hold.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: EXEC_FILE_BUFFER, EXIT, HeldPr, aimedFlags, aimedIfKeyed, disarmAutoMerge, holdDecision, holdRepository, hostRun, mention, pullRequestOf, untilOf, usage, writeUntilMarker. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { flagValue } from "./lib/cli-flags.ts";
import { disarmVerdict } from "./pr-hold-state.ts";
import { parseWaits, WAIT_MARKER } from "./wait-condition.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { assertNoLeakInArgv } from "./lib/leak-patterns.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";

export const EXIT = { DONE: 0, REFUSED: 1, CANNOT_ASK: 2, DISPLACED_NOT_HELD: 3 };

/**
 * The pull request a hold is about, with its repository (`owner/repo`) and the project's key for it: `""` is the first repository (#3479).
 */
export type HeldPr = { number: number, repo: string, key: string };

/** @param pr @returns {string} how a message names it: `#7`, or `agent-org#7` */
export const mention = (pr: HeldPr): string => (pr.key === "" ? `#${pr.number}` : `${pr.key}#${pr.number}`);

/** @param pr @returns {string} the same aim as text for a command an operator is told to type, with its trailing space */
export const aimedFlags = (pr: HeldPr): string => (pr.key === "" ? "" : `--repo ${pr.repo} `);

/** What `execFileSync` let a program print before it cut it off (1 MiB), which every `gh` call here has been held to. */
const EXEC_FILE_BUFFER = 1024 * 1024;

/**
 * THE PULL REQUEST THE COMMAND LINE NAMES (#3479): `<n>` or `owner/repo#<n>`, and `--repo-key=<key>`. A line that names none, or a repository the
 * project does not declare, is a refusal and the process ends here with nothing written.
 * @param argv @returns {HeldPr}
 */
export function pullRequestOf(argv: readonly string[]): HeldPr {
  const named = /^(?:([\w.-]+\/[\w.-]+)#)?(\d+)$/.exec(argv.slice(2).find((a) => /^(?:[\w.-]+\/[\w.-]+#)?\d+$/.test(a)) ?? "");
  const number = Number(named?.[2]);
  if (!named || !Number.isInteger(number) || number <= 0) {
    process.stderr.write(usage());
    process.exit(EXIT.CANNOT_ASK);
  }
  const where = holdRepository({ key: flagValue(argv, "repo-key"), ref: named[1] ?? null }, homeProjectDeclaration().code);
  if ("error" in where) {
    process.stderr.write(`${where.error}\n`);
    process.exit(EXIT.CANNOT_ASK);
  }
  return { number, ...where };
}

/**
 * WHICH REPOSITORY A HOLD IS ABOUT, resolved through the project declaration and REFUSED when the project does not declare it (#3479).
 * Every `gh` call here is aimed at the answer, so a key can never fall back to the first repository's pull request of the same number.
 * `ref` is the positional `owner/repo` of `owner/repo#n`, or `null`; `key` the `--repo-key=` value, or `undefined`.
 * @param asked @param {readonly { key: string, repo: string }[]} code the declared code repositories
 * @param asked.key `key` the `--repo-key=` value, or `undefined`.
 * @param asked.ref `ref` is the positional `owner/repo` of `owner/repo#n`, or `null`
 * @returns
 */
export function holdRepository({ key, ref }: { key: string | undefined; ref: string | null; }, code: readonly { key: string; repo: string; }[]): { repo: string; key: string; } | { error: string; } {
  const declared = code.map((entry) => `${entry.key === "" ? "(none: the first)" : entry.key} = ${entry.repo}`).join(", ");
  const byKey = key === undefined ? undefined : code.find((entry) => entry.key === key);
  const byRef = ref === null ? undefined : code.find((entry) => entry.repo === ref);
  const isUnmatched = (key !== undefined && !byKey) || (ref !== null && !byRef);
  if (isUnmatched) {
    return { error: `REFUSING: ${key !== undefined && !byKey ? `--repo-key=${key}` : ref} is not a repository this project declares, so nothing was written. Declared: ${declared}.` };
  }
  if (byKey && byRef && byKey !== byRef) {
    return { error: `REFUSING: --repo-key=${key} names ${byKey.repo} and the pull request names ${ref}; they are two repositories. Say one.` };
  }
  const found = byKey ?? byRef ?? code.find((entry) => entry.key === "");
  return found ? { repo: found.repo, key: found.key } : { error: `REFUSING: the project declares no first code repository. Declared: ${declared}.` };
}

function usage() {
  return "usage: pr-hold.ts <pr-number | owner/repo#n> [--repo-key=<key>] [--session=<name>] [--release] [--steal] [--until=<state> <ref> | manual]\n"
    + "  with --session: takes the hold (or releases it with --release)\n"
    + "  without       : reports who holds it and writes nothing\n";
}

/**
 * WHAT THE HOLD WAITS FOR, validated BEFORE anything is written (#2996): `--until=closed #2867`, or `manual`, or nothing. A value outside the grammar is
 * refused, because `Waiting-for: soon` is the sentence the grammar exists to end, and a refusal after the label was taken would leave a hold nobody can read.
 * @returns
 */
export function untilOf(argv: readonly string[]): { value: string | null; error?: string; } {
  const value = flagValue(argv, "until");
  if (value === undefined) return { value: null };
  const [wait, ...extra] = parseWaits(`Waiting-for: ${value}`);
  if (extra.length === 0 && wait && wait.state !== "unreadable") return { value };
  return { value: null, error: `REFUSING --until=${JSON.stringify(value)}: it is not a condition the gate can read. Use \`closed #<n>\`, \`merged #<n>\`, `
    + "`labelled <label> #<n>`, `unlabelled <label> #<n>` (a reference is `#n` or `owner/repo#n`), or `manual`, which is counted and expires after 4 hours." };
}

/**
 * RECORD WHY THE PR IS HELD, as a comment, because a label holds no text. THE MARKER IS WRITTEN FOR EVERY TAKE, with or without \`--until\`: the
 * newest marker is the hold's reason, so a hold taken with none must supersede an older hold's condition rather than inherit it. Read back, like
 * every write here.
 * @param pr @param {string} session @param {string | null} until @returns {boolean} whether the marker is on the PR
 */
export function writeUntilMarker(pr: HeldPr, session: string, until: string | null): boolean {
  const body = [WAIT_MARKER, `Held by \`${session}\`.`,
    until === null ? "No condition was named, so nothing says when this hold ends." : `Waiting-for: ${until}`].join("\n");
  try {
    // #1053: the runner's guard refuses a body that leaks, before anything is sent.
    const run = hostRun();
    rows().commentOnPull({ repo: pr.repo, number: pr.number, body, run });
    return rows().readPullComments({ repo: pr.repo, number: pr.number, run }).some((comment) => comment.body.trim() === body);
  } catch {
    return false;
  }
}

/**
 * PURE: what should taking a hold do, given who already holds it?
 *
 * Separated from the `gh` calls so every outcome is testable without a network — including the two that
 * cannot be produced on demand against a live API (a failed lookup, and a PR held by a third party).
 *
 * `displaces` IS THE WHOLE FIX FOR #268's FIRST REAL USE. `--steal` printed "STEALING from X" and then
 * only ADDED its own label, leaving both holders on the PR — so the thief was simultaneously a holder and
 * refused by `merge-guard`, and the refusal named somebody who no longer thought they held it. That is
 * this command's own argument turned on itself: `--steal` exists because `--add-label` is idempotent and
 * so says nothing about what happened, and the fix said nothing about what happened either.
 *
 * Found by `dispatcher` running it against the real PR within a minute of it being pushed, which no unit
 * test here could have done — these exercise the decision, and the defect was in the WRITE.
 *
 * @returns
 */
export function holdDecision({ holders, session, steal }: { holders: string[]; session: string; steal: boolean; }): { act: boolean; code: number; message: string; displaces: string[]; } {
  const others = holders.filter((held) => held !== session);
  if (others.length === 0) {
    return holders.includes(session)
      ? { act: false, code: EXIT.DONE, displaces: [], message: `you (${session}) already hold it — nothing to do` }
      : { act: true, code: EXIT.DONE, displaces: [], message: "it was unheld" };
  }
  if (!steal) {
    return { act: false, code: EXIT.REFUSED, displaces: [],
      message: `REFUSING: ${others.join(", ")} holds it. Ask them `
      + "to release it, or pass --steal, which says so in the output rather than doing it quietly" };
  }
  return { act: true, code: EXIT.DONE, displaces: others,
    message: `STEALING from ${others.join(", ")} — say why to them` };
}

/**
 * TURN AUTO-MERGE OFF, AND READ THE STATE BACK RATHER THAN THE EXIT CODE.
 *
 * #645: a hold that only labelled did not stop anything. Nothing in this repository disarmed a PR --
 * `git grep "disable-auto"` was EMPTY -- so once `gh pr merge --auto` had been enabled, GitHub completed
 * the merge when the checks went green and no label was consulted. A ruling at 09:05 could not stop a
 * merge at 09:16 on a PR armed at 09:00.
 *
 * The read-back is `autoMergeRequest` FROM THE API, never this command's exit status: a disarm on a PR
 * that is already merging returns success having changed nothing, which is a verification sharing a
 * failure mode with the action. And the write is attempted even when the PR is not armed, because
 * "already off" and "turned off" are the same end state and asking first would be one more round trip
 * that can race.
 *
 * @returns
 */
export function disarmAutoMerge(pr: HeldPr): { disarmed: boolean; reason: string; } {
  try {
    rows().disarmHeldPull({ number: pr.number, ...aimedIfKeyed(pr), run: hostRun() });
  } catch {
    // NOT a failure on its own: `gh` exits non-zero when auto-merge was never enabled. The state read
    // below is what decides, which is the whole point of not trusting the exit code in either direction.
  }
  let after;
  try {
    after = rows().autoMergeRequestOfHeldPull({ number: pr.number, ...aimedIfKeyed(pr), run: hostRun() });
  } catch (cause) {
    return { disarmed: false, reason: "COULD NOT READ `autoMergeRequest` back after disarming: "
      + `${(cause as Error).message}. Unverified is not disarmed -- check by hand.` };
  }
  return disarmVerdict(after);
}

/**
 * The calls of the first repository that never carried `--repo` (the merge and the auto-merge read) stay as they were; a keyed one
 * is aimed, because without it `gh` answers for whatever repository the working directory is (#3479).
 * @param pr @returns {{ repo?: string }}
 */
export const aimedIfKeyed = (pr: HeldPr): { repo?: string } => (pr.key === "" ? {} : { repo: pr.repo });

/**
 * The code host's program, run as this command always ran `gh`: what it says on stderr kept to the failure (the label that was not found is read off it), and the leak guard in the RUNNER, so a body is checked
 * wherever it is sent (#1053: every script that sends a body to GitHub is declared in `TRACKER_WRITERS` and guarded). A11-160: the process is the code host's, and what is asked of it is a named operation of its rows.
 * @returns
 */
export const hostRun = (): RowsRun => rows().runnerWith({ echo: false, maxBuffer: EXEC_FILE_BUFFER, guard: (args) => assertNoLeakInArgv(rows().command, [...args]) });
