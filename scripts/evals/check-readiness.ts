#!/usr/bin/env node
/**
 * The full result, with the model's reasons, stays in the state directory; only `publicResultOf` of it is written into this checkout.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { queueFileOf } from "../../src/install/instance-queue.ts";
import { present } from "../../src/lib/present.ts";
import { realExecAsync } from "../../src/plugins/programs/real-seams.ts";
import { tokensOfResult } from "../../src/run-eval/worker.ts";
import { outcomesPath, readOutcomes } from "../../src/ticket-mode/outcomes/outcome-record.ts";
import { readQueueAt } from "../../src/ticket-mode/queue-store/read.ts";
import { askHeadless } from "../../src/ticket-mode/readiness/headless-claude.ts";
import { READINESS_BOUNDS } from "../../src/ticket-mode/readiness/readiness.ts";
import { checkPaths, historiesOf, linkOf, pickSet, publicResultOf, verdictOf } from "../../src/ticket-mode/readiness/readiness-check.ts";
import type { CheckedResult, CheckResult } from "../../src/ticket-mode/readiness/readiness-check.types.ts";
import { readinessPrompt } from "../../src/ticket-mode/readiness/scores/prompt.ts";
import { answerOf } from "../../src/ticket-mode/readiness/scores/reply.ts";
import { readTicketSettings } from "../../src/ticket-mode/settings/host-file-reading.ts";
import type { CheckedTicket, SetTicket } from "./check-readiness.types.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

/**
 * The value after `--name` on the command line, or `fallback`.
 * @param name the flag's name, without its dashes
 * @param fallback the value when the flag is not given
 */
const option = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1] ?? fallback;
};

const settings = readTicketSettings();
const paths = checkPaths(settings.stateDir, root);
const setFile = option("set", paths.set);
const known = new Map((JSON.parse(readFileSync(setFile, "utf8")) as SetTicket[]).map((ticket) => [ticket.key, ticket]));
const records = readOutcomes(outcomesPath(settings.stateDir));
const histories = historiesOf(records, readQueueAt(queueFileOf(settings), settings.max).runLog ?? {});
const picked = pickSet(records);
const missing = picked.filter((key) => !known.has(key));
if (missing.length > 0) throw new Error(`${setFile} has no text for ${missing.join(", ")}: add each picked ticket's key, title, project and description`);

const ask = askHeadless(realExecAsync, paths.askIn, READINESS_BOUNDS);

/**
 * One picked ticket scored by the board's scorer, with its history. A reply that holds no score is kept as failed, and left out of the comparison.
 * @param key the ticket's key in the set
 * @returns the checked ticket, and the tokens its call spent
 */
async function checked(key: string): Promise<CheckedTicket> {
  const ticket = present(known.get(key), "the text of the picked ticket");
  const answer = await ask(readinessPrompt(ticket));
  const tokens = tokensOfResult(answer.stdout) ?? 0;
  const scored = answerOf(answer);
  const history = present(histories.get(key), "the history of the picked ticket");
  const result: CheckedResult = "failed" in scored ? { ...history, score: null, reasons: [], failed: scored.failed } : { ...history, ...scored };
  return { result, tokens };
}

/**
 * Adds the result of a checked ticket to `tickets`.
 * @param tickets the results so far, which this adds to
 * @param ticket the checked ticket
 * @returns the tokens its call spent
 */
function pushChecked(tickets: CheckedResult[], ticket: CheckedTicket): number {
  tickets.push(ticket.result);
  return ticket.tokens;
}

/** The cap is read before each call, so the last call may pass it by one call's spend, and a call whose output reports no tokens adds none. */
let spentTokens = 0;
const tickets: CheckedResult[] = [];
for (const key of picked) {
  if (spentTokens >= settings.evalTokenCap) break;
  spentTokens += pushChecked(tickets, await checked(key));
}
const score = linkOf(tickets);
const isCapped = tickets.length < picked.length;
const verdict = `${verdictOf(score)}${isCapped ? ` Capped at ${settings.evalTokenCap} tokens after ${tickets.length} of ${picked.length} tickets.` : ""}`;
const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const stored: CheckResult = { ranAt: new Date().toISOString(), sha, model: READINESS_BOUNDS.model, capped: isCapped, score, verdict, tickets };
for (const [path, result] of [[paths.full, stored], [paths.public, publicResultOf(stored)]] as const) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`);
}
process.stdout.write(`${verdict}\nTokens spent: ${spentTokens}.\n`);
