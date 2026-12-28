// @ts-check
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { attempt } from "../lib/attempt.ts";
import type { CodexLine, CountedReview, ReviewAsk, ReviewRun, TurnTokens } from "./codex-reviewer.types.ts";

const TWENTY_MINUTES = 1_200_000;
const BIG_BUFFER = 256 * 1024 * 1024;
const runAsync = promisify(execFile);

/**
 * Ask the reviewer, working in `cwd`, and return its last message. Throws when `codex` fails or runs past twenty minutes. There is one copy, so the two evals' verdicts come from the same reviewer, started the same way.
 * @param ask the reviewer's prompt, tree, model and effort
 * @param options the flags placed before the prompt
 */
export async function codexReview(ask: ReviewAsk, options: readonly string[] = []): Promise<string> {
  const { text } = await runCodex(ask, options);
  return text;
}

/**
 * Run `codex exec` with `options` before the prompt and return its last message and what it printed. Throws when `codex` fails or runs past twenty minutes.
 * Closing stdin is needed, since `codex exec` given a prompt and an open stdin waits for stdin to end and appends it. Nothing posts: the sandbox is read-only and has no network.
 * @param given the reviewer's ask
 * @param given.cwd the tree the reviewer reads
 * @param given.prompt the prompt the reviewer is given
 * @param given.model the model to run
 * @param given.effort the reasoning effort to run it at
 * @param options the flags placed before the prompt
 */
async function runCodex({ cwd, prompt, model, effort }: ReviewAsk, options: readonly string[]): Promise<ReviewRun> {
  const directory = mkdtempSync(join(tmpdir(), "review-eval-reply-"));
  const last = join(directory, "last-message.md");
  const running = runAsync("codex", ["exec", "--model", model, "-c", `model_reasoning_effort="${effort}"`, "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral", ...options,
    "--cd", cwd, "--output-last-message", last, prompt], { timeout: TWENTY_MINUTES, maxBuffer: BIG_BUFFER });
  running.child.stdin?.end();
  const { stdout } = await running;
  return { text: readFileSync(last, "utf8"), stdout };
}

/**
 * Ask the reviewer, working in `cwd`, and return its last message and the tokens it spent (A11-440). Throws when `codex` fails or runs past twenty minutes. Only this call passes `--json`, so the other callers' runs are unchanged.
 * @param ask the reviewer's prompt, tree, model and effort
 */
export async function codexReviewCounted(ask: ReviewAsk): Promise<CountedReview> {
  const { text, stdout } = await runCodex(ask, ["--json"]);
  return { text, tokens: codexTokensOf(stdout) };
}

/**
 * The tokens of every `turn.completed` event in `codex exec --json`'s output, or null when it has none. Lines that are not JSON are skipped. A reply with no such event, or one whose usage lacks either number, has unknown tokens, never 0. PURE.
 * @param stdout the output of `codex exec --json`
 */
export function codexTokensOf(stdout: string): number | null {
  const turns = stdout.split("\n").map(turnTokensOf).filter((turn) => turn !== undefined);
  if (turns.length === 0) return null;
  let total = 0;
  for (const turn of turns) {
    if (turn.tokens === null) return null;
    total += turn.tokens;
  }
  return total;
}

/**
 * The tokens of one `line` of the output: `{ tokens: null }` for a completed turn that does not say them, `undefined` for any other line. Codex's input count includes the cached part and its output count the reasoning, so a turn's tokens are the two added. PURE.
 * @param line one line of the output
 */
function turnTokensOf(line: string): TurnTokens | undefined {
  const parsed = attempt((): CodexLine | null => JSON.parse(line));
  if (!parsed.ok || parsed.value?.type !== "turn.completed") return undefined;
  const { input_tokens: input, output_tokens: output } = parsed.value.usage ?? {};
  return { tokens: typeof input === "number" && typeof output === "number" ? input + output : null };
}
