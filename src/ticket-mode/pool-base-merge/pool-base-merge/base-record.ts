// @ts-check
/** Records what the board did about a pull request's base, and says it on the card and in the log once for a head. */
import { baseMergeWords } from "../../board-view/pull-requests/base-merge-words.ts";
import { log, update } from "../../pool/pool-state.ts";
import type { BaseMerge } from "../../pool-settle/pool-outcome.types.ts";
import { logEvent } from "../../queue/run-log.ts";
import type { BaseMergeStep } from "../../queue/run-log.types.ts";
import type { RememberInput } from "./base-record.types.ts";

/** The steps that are events of the run's log: the others are the sweep's own bookkeeping. */
const LOGGED: ReadonlySet<BaseMerge["step"]> = new Set<BaseMerge["step"]>(["merging", "behind", "round", "waiting", "capped", "held"]);

/**
 * Remember `next` for the pull request, and say it on the run's card and in the log when it is a step the board takes and it is new for the head (the card reads each step once for a head).
 * @param given the pool, the run, the pull request, the branch it merges into and the base merge to record
 * @param given.ctx the pool's context
 * @param given.entry the run
 * @param given.url the pull request's address
 * @param given.base the branch the pull request merges into, or null
 * @param given.next the base merge to record
 */
export function rememberBase({ ctx: context, entry, url, base, next }: Readonly<RememberInput>): void {
  const before = context.baseMerges.get(url);
  context.baseMerges.set(url, { ...next, at: next.at ?? context.now() });
  const { step } = next;
  const isNothingNew = !LOGGED.has(step) || (before?.head === next.head && before.step === step);
  if (isNothingNew) return;
  const logged = step as BaseMergeStep;
  log(`${entry.ticket.key}: ${baseMergeWords(url, base, logged)}`);
  update(context, (queue) => logEvent(queue, entry.ticket.key, { at: context.now(), body: { kind: "base-merge", url, base, step: logged } }));
}
