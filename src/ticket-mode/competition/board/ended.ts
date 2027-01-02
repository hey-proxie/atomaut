/** A competition that is over: the run is queued without its mark, or a person is asked. */
import { appendOutcomeSaying } from "../../outcomes/append-record.ts";
import { outcomeRecordOf } from "../../outcomes/outcome-record.ts";
import { outcomeSubjectOf } from "../../outcomes/round-end.ts";
import { log, update } from "../../pool/pool-state.ts";
import { markCompeted } from "../../queue/queue-competing.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import { finish } from "../../queue/queue-transitions.ts";
import { logEvent, shortReason } from "../../queue/run-log.ts";
import type { Asked, Competed, Ended, Watched } from "./board.types.ts";

/** Keeps on the run of `watched` what its competition came to, logs it, and asks a person when no candidate won; `outcome` says how it ended and what it used. */
export function ended(watched: Watched, outcome: Ended): void {
  const { result, cost } = outcome;
  const { context, entry, competing } = watched;
  const { key } = entry.ticket;
  const competed: Competed = { step: competing.step, folder: competing.folder, result: result.kind, ...cost };
  const logged = { at: context.now(), body: { kind: "ticket-process", name: "competition", step: "ended", detail: shortReason(result.reason) ?? "" } } as const;
  update(context, (queue) => logEvent(markCompeted(queue, key, competed), key, logged));
  log(`${key}: its competition ended: ${result.kind} (${result.reason})`);
  if (result.kind === "person") askPerson({ context, key, since: competing.since }, result.reason);
}

function askPerson(asked: Asked, reason: string): void {
  const { context, key } = asked;
  const entry = find(context.store.get(), key) as Entry;
  recordCost(asked, entry);
  const question = `Two builds competed and neither was chosen: ${reason}. Retry starts an ordinary run, which uses a patch only if a Decision on the ticket names it`;
  const counted: Competed = { ...(entry.competition as Competed), isCounted: true };
  update(context, (queue) => markCompeted(finish(queue, key, { outcome: { kind: "needs-human", reason: question }, now: context.now() }), key, counted));
}

function recordCost({ context, since }: Asked, entry: Entry): void {
  const rounds = [{ startedAt: since, endedAt: context.now(), outcome: "needs-human" as const }];
  appendOutcomeSaying(context.settings.stateDir, outcomeRecordOf(outcomeSubjectOf(entry), { since, rounds }));
}
