// @ts-check
/**
 * A review that cannot be done, as the board keeps it and says it (HEY-275): the reviewer's own words cleaned, the line the run's card shows, and what the worker is asked. PURE.
 */
import { stripAnsi } from "../../lib/text/strip-ansi.ts";
import type { ReviewBlock } from "../../plugins/contracts/reviewer.types.ts";
import { redactForLog } from "../pane-screen/pane-redact.ts";
import { missList } from "../paperwork/list.ts";
import type { Blocked } from "../reviewer-port/reviewer-memory-file.types.ts";

/** How every line about a blocked review starts on a run: the signal for a wait nobody answers leaves such a line out, since the block is routed by itself. */
export const REVIEW_BLOCKED_PREFIX = "review blocked: ";

const COMMAND_LIMIT = 200;
const REASON_LIMIT = 500;

/** The block the board keeps of what a reviewer `wrote`, its words fit for a card, a log and a prompt; the reason goes into a longer sentence, so its last full stop is dropped. PURE. */
export const blockedFrom = (wrote: ReviewBlock): Blocked =>
  ({ fault: wrote.fault, command: said(wrote.command, COMMAND_LIMIT), reason: said(wrote.reason, REASON_LIMIT).replace(/\.$/, ""), at: wrote.at });

/** `text` on one line, redacted, and cut at `limit` characters. PURE. */
function said(text: string, limit: number): string {
  const line = redactForLog(stripAnsi(text)).replaceAll(/\s+/g, " ").trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

/** What the reviewer of a `blocked` review could not do, and why. PURE. */
export const couldNotRun = (blocked: Blocked): string => (blocked.misses === undefined ? `the reviewer could not run \`${blocked.command}\`: ${blocked.reason}` : `no reviewer started, with ${blocked.reason}`);

/** Who moves a blocked review on, by whose fault it is. */
const NEXT: Readonly<Record<Blocked["fault"], string>> = {
  acceptance: "the worker is asked to change the acceptance",
  environment: "the host needs mending; the review starts again on a restart or a new push",
};

/** The line the run's card shows for a `blocked` review: what could not run, why, and what happens next. PURE. */
export const blockedLine = (blocked: Blocked): string => `${REVIEW_BLOCKED_PREFIX}${couldNotRun(blocked)}; ${blocked.misses === undefined ? NEXT[blocked.fault] : "the worker is asked to add it"}`;

/** What the worker's round is asked for the pull request at `url`, whose acceptance stops its review, as `blocked` says. PURE. */
export const acceptanceRoundLine = (url: string, blocked: Blocked): string => (blocked.misses === undefined
  ? `The review of ${url} could not be done: ${couldNotRun(blocked)}. Change the acceptance so that it runs in a review checkout, then push.`
  : `No reviewer started. ${missList(url, blocked.misses)}\nAdd all of it: edit the description, and push only for what is in a file. The review starts by itself.`);
