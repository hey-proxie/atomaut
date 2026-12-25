/** The tick's read memo: an identical read-only `gh` answer is kept for the tick, and any other call forgets it. */
import { isGraphqlRead } from "../../../gh/gh-conditional.ts";
import type { GhRunInRepository } from "../../index.types.ts";
import { aimedRepository } from "./gh-spawn.ts";

/**
 * agent-org#1095: AN IDENTICAL READ IS ASKED ONCE A TICK. The gate's readers each ask for the lists they need and several ask for the same one: 567 to 745
 * `gh` calls a tick, `pr list --state merged --limit 100` eight times and `pr list --state open --limit 20` seven, until the tick's 300 s ran out
 * (`GATE OUT OF BUDGET`, 30 times in 3 h) and a release it had decided was refused for the primary rate limit it had spent on its own repeats. `plugins/github/wrapper/gh`
 * answers an identical read from disk for 20 s, which is shorter than the tick, so the repeat went to GitHub.
 *
 * WHAT IS REMEMBERED is the successful answer to a read-only call, by repository and argv (`readOnlyGh`). A refusal is never kept, so a read that failed is
 * asked again as it was. ANY OTHER CALL FORGETS EVERYTHING, before its answer is used and whether it threw or not, so a read after a write is fresh; a
 * write by another process is not seen from here, which is why the memo is held by the gate alone (`isGateProcess`) and never by a CLI that imports
 * this file (`row-claim` writes and then reads back through `runBatch`). A process the tick ends is the memo's end: nothing is written to disk.
 */
export const readMemo = { on: false, answers: new Map<string, string>(), bytes: 0, hits: 0 };

/** The most the memo holds (a `gh` body may be 32 MiB): past it an answer is returned and not kept, which is a repeat call, never a wrong answer. */
export const READ_MEMO_MAX_BYTES = 64 * 1024 * 1024;

/** `gh` verbs that only read, beside `pr|issue list|view` and `api`, which `readOnlyGh` tells by their flags. A verb that is not named here is a write. */
const READ_VERBS = new Set(["run list", "run view", "label list", "pr checks", "pr diff", "repo view"]);

export const callKey = (commandArguments: string[], repository: string | undefined = "") => JSON.stringify([repository, commandArguments]);

/** Turn the memo on, emptied. The gate holds it for its own process (below); a test holds it for the one it makes. */
export function holdReadMemo(): void {
  readMemo.on = true;
  emptyReadMemo();
}

/** Turn the memo off, emptied. */
export function releaseReadMemo(): void {
  readMemo.on = false;
  emptyReadMemo();
}

function emptyReadMemo(): void {
  readMemo.answers.clear();
  readMemo.bytes = 0;
  readMemo.hits = 0;
}

/** @returns how many calls the memo answered and how many answers it holds: what the gate prints at the end of a tick, so the next reading of reads per tick can be taken */
export const readMemoReading = () => ({ hits: readMemo.hits, held: readMemo.answers.size });

export const forgetReads = () => {
  readMemo.answers.clear();
  readMemo.bytes = 0;
};

/**
 * `run`, answering a read it has answered before from memory. Outside `metered` on purpose: an answer from memory is not a GraphQL read and spends no point of the
 * tick's budget. The key resolves the repository as `ghWithin` does (`repo = activeRepo`), so one argv aimed at two repositories is two reads.
 */
export const memoised = (run: GhRunInRepository) => (commandArguments: string[], repository?: string): string => {
  if (!readMemo.on) return run(commandArguments, repository);
  if (!readOnlyGh(commandArguments)) return runThenForget(run, commandArguments, repository);
  return answerRead(run, commandArguments, repository);
};

function runThenForget(run: GhRunInRepository, commandArguments: string[], repository: string | undefined): string {
  try {
    return run(commandArguments, repository);
  } finally {
    forgetReads();
  }
}

function answerRead(run: GhRunInRepository, commandArguments: string[], repository: string | undefined): string {
  const key = callKey(commandArguments, repository ?? aimedRepository());
  const held = readMemo.answers.get(key);
  if (held !== undefined) {
    readMemo.hits += 1;
    return held;
  }
  const answer = run(commandArguments, repository);
  if (typeof answer === "string") rememberRead(key, answer);
  return answer;
}

export function rememberRead(key: string, answer: string): void {
  if (readMemo.bytes + answer.length > READ_MEMO_MAX_BYTES) return;
  readMemo.answers.set(key, answer);
  readMemo.bytes += answer.length;
}

/**
 * Does this `gh` call only READ? Anything that cannot be shown to is a write: the cost of a wrong "write" is one repeated read, and of a wrong "read" a stale
 * answer after a change. A GraphQL query is a read and a mutation is not (`isGraphqlRead`); a REST call is a read when it is a GET, and `gh api` makes it a
 * POST by itself when it is given a field or a body without a method.
 * @param commandArguments the `gh` arguments of the call
 */
export function readOnlyGh(commandArguments: string[]): boolean {
  if (isGraphqlRead(commandArguments)) return true;
  const [head, verb] = commandArguments;
  if (head !== "api") return READ_VERBS.has(`${head} ${verb}`);
  if (verb === "graphql") return false;
  const method = methodOf(commandArguments);
  if (method !== undefined) return method.toUpperCase() === "GET";
  return commandArguments.every((argument) => !/^(-[fF]|--field|--raw-field|--input)/.test(argument));
}

/**
 * The `--method` an `api` call names, in any of `--method M`, `--method=M`, `-X M` and `-XM`; `undefined` when it names none.
 * @param commandArguments the `gh` arguments of the call
 */
function methodOf(commandArguments: string[]): string | undefined {
  for (const at of commandArguments.keys()) {
    const method = methodNamedAt(commandArguments, at);
    if (method !== undefined) return method;
  }
  return undefined;
}

function methodNamedAt(commandArguments: string[], at: number): string | undefined {
  const argument = commandArguments[at];
  if (argument === "--method" || argument === "-X") return commandArguments[at + 1];
  return /^(?:--method=|-X)(.+)$/.exec(argument)?.[1];
}
