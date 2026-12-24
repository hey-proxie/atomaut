// @ts-check
/**
 * The stable code of a failure the board logs (HEY-289): its line ends `error=<code>`, then `ticket=<KEY>` and `run=<id>` when it has them. The monitoring rules count such a line under its code and not under its
 * words, so a changed message or a changed error text is still the same kind of failure (`host/monitoring/grafana/provisioning/alerting/rules.yaml`, whose queries read the tail this writes).
 * @module
 */
import { oneLine } from "../../lib/level-line.ts";

/** Every code, in one list: a new one is added here. */
export const ERROR_CODES = [
  "tracker-comment-failed",
  "tracker-write-failed",
  "run-crashed",
  "new-ticket-run-failed",
  "publish-run-failed",
  "reviewer-start-failed",
  "signal-source-failed",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** What a failure line is filed under: its code, and the ticket and the run it is about, when it has them. */
export type ErrorTags = Readonly<{ code: ErrorCode; ticket?: string; run?: string }>;

/** `words` as one line that ends with its tags, `code`, `ticket` and `run`: a line break in an error's message would leave the code on a line of its own, apart from what failed. PURE. */
export function errorLine(words: string, { code, ticket, run }: ErrorTags): string {
  const tail = [`error=${code}`, ...(ticket === undefined ? [] : [`ticket=${ticket}`]), ...(run === undefined ? [] : [`run=${run}`])];
  return `${oneLine(words)} ${tail.join(" ")}`;
}
