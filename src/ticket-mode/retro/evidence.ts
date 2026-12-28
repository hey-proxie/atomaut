// @ts-check
/** The retro makes no request of the tracker or the code host: it reads only what the board already keeps. */
import type { OutcomeRecord } from "../outcomes/index.types.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import type { CapEvent, EvidenceInput, EvidenceNote, FinishedEvent, ItemText, RereviewEvent, RetroItem, RoundEvent, StandoffEvent, VerdictEvent } from "./evidence.types.ts";

/** How many days back a retro reads. */
export const RETRO_DAYS = 7;

/** The longest one item's text is kept: a re-review's reasons can run to 2000 characters. */
const ITEM_TEXT_MAX = 400;

/** The most items one repository's retro reads: its newest. */
export const ITEMS_MAX = 200;

/** The rounds whose cause is something a worker got wrong, rather than a person's own round. */
const FIX_ROUNDS: ReadonlySet<string> = new Set(["feedback", "checks", "conflict", "ci-budget"]);

/** The outcomes a run's `finished` event is not read for: it ended well, or handed back to a person, which its own `needs-you` event already says in the same words. */
const UNREAD_ENDS: ReadonlySet<string> = new Set(["ready-pr", "done", "checked", "needs-human"]);

/** The cap's steps that say something went wrong: the run reached the cap, and what the planner decided. Waiting on a ticket and resuming are not. */
const CAP_STEPS: ReadonlySet<string> = new Set(["planner", "decided"]);

/**
 * The first start of run `run` (`<key>@<ms>`). PURE.
 * @param run the run's id
 */
const startOf = (run: string): number => Number(run.slice(run.lastIndexOf("@") + 1));

/**
 * The retro's items by repository, from the runs active since `since` (their latest record is at or after it) and the run log's events since then: each event read by {@link itemOf}, given to
 * the run of its ticket that started last before it, and listed under each of that run's repositories, newest {@link ITEMS_MAX} kept, oldest first. PURE.
 * @param given the records, the run log and the start of the window
 * @param given.records the outcome records of the runs
 * @param given.runLog each ticket's run events
 * @param given.since when the retro's window starts, in ms
 */
export function retroEvidence({ records, runLog, since }: EvidenceInput): Map<string, RetroItem[]> {
  const runsOf = new Map<string, OutcomeRecord[]>();
  const fresh = records.filter((each) => each.at >= since);
  for (const record of fresh) runsOf.set(record.ticket, [...(runsOf.get(record.ticket) ?? []), record]);
  const byRepository = new Map<string, RetroItem[]>();
  for (const [ticket, events] of Object.entries(runLog)) {
    const fresh = events.filter((each) => each.at >= since);
    for (const event of fresh) noteEvidence({ ticket, event, runsOf, byRepo: byRepository });
  }
  return new Map([...byRepository].map(([repository, items]) => [repository, items.toSorted((a, b) => a.at - b.at).slice(-ITEMS_MAX)]));
}

function noteEvidence({ ticket, event, runsOf, byRepo }: EvidenceNote): void {
  const item = itemOf(event);
  const record = runAt(runsOf.get(ticket) ?? [], event.at);
  if (item === null || record === undefined) return;
  const read: RetroItem = { run: record.run, at: event.at, source: item.source, text: oneLine(item.text) };
  for (const repository of record.repos) byRepo.set(repository, [...(byRepo.get(repository) ?? []), read]);
}

/**
 * The source and text `event` gives the retro, or null when it is not one the retro reads. PURE.
 * @param event the run log's event
 */
export function itemOf(event: RunEvent): ItemText | null {
  switch (event.kind) {
    case "needs-you": { return { source: "needs-you", text: event.reason };
    }
    case "auto-answered": { return { source: "needs-you:answered", text: `a question the answerer settled from what is written down: ${event.answer}` };
    }
    case "round": { return fixRoundItem(event);
    }
    case "verdict": { return verdictItem(event);
    }
    case "rereview": { return rereviewItem(event);
    }
    default: { return endItemOf(event);
    }
  }
}

function endItemOf(event: RunEvent): ItemText | null {
  switch (event.kind) {
    case "cap": { return capItem(event);
    }
    case "standoff": { return standoffItem(event);
    }
    case "finished": { return finishedItem(event);
    }
    default: { return null;
    }
  }
}

function verdictItem(event: VerdictEvent): ItemText | null {
  return event.review === "changes-requested" ? { source: "review", text: `the reviewer requested changes on ${event.url}` } : null;
}

function rereviewItem(event: RereviewEvent): ItemText | null {
  return event.verdict === "not-convinced" ? { source: "rereview", text: event.reasons } : null;
}

/**
 * The item a `round` event gives the retro: a round whose cause is something a worker got wrong and that names its reason, else `null`. PURE.
 * @param event the round event
 */
function fixRoundItem(event: RoundEvent): ItemText | null {
  return FIX_ROUNDS.has(event.cause) && event.reason !== null ? { source: `round:${event.cause}`, text: event.reason } : null;
}

/**
 * The item a `cap` event gives the retro: a cap step that says something went wrong, else `null`. PURE.
 * @param event the cap event
 */
function capItem(event: CapEvent): ItemText | null {
  return CAP_STEPS.has(event.step) ? { source: "cap", text: capText(event) } : null;
}

/**
 * What a cap step says in words: its detail when it holds one, else that the run reached the round cap. PURE.
 * @param event the cap event
 */
function capText(event: CapEvent): string {
  return event.detail === null ? `the run reached the round cap (${event.step})` : `cap ${event.step}: ${event.detail}`;
}

/**
 * The item a `standoff` event gives the retro: every step but `settled`, else `null`. PURE.
 * @param event the stand-off event
 */
function standoffItem(event: StandoffEvent): ItemText | null {
  return event.step === "settled" ? null : { source: "standoff", text: standoffText(event) };
}

/**
 * What a stand-off step says in words: its detail when it holds one, else the stand-off and its step. PURE.
 * @param event the stand-off event
 */
function standoffText(event: StandoffEvent): string {
  return event.detail === null ? `stand-off on ${event.url} (${event.step})` : `stand-off ${event.step}: ${event.detail}`;
}

/**
 * The item a `finished` event gives the retro: an end that is neither an unread one nor one that names no reason, else `null`. PURE.
 * @param event the finished event
 */
function finishedItem(event: FinishedEvent): ItemText | null {
  return UNREAD_ENDS.has(event.outcome) || event.reason === undefined ? null : { source: `finished:${event.outcome}`, text: event.reason };
}

/**
 * Of one ticket's `runs`, the one that started last at or before `at`, when its record reaches `at`; undefined when none does. A record is written when a round ends, so an event after a run's latest round waits for the record that covers it and is never given to an earlier run. A lesson must cite its runs, so an event no record covers is not read. PURE.
 * @param runs the outcome records of one ticket's runs
 * @param at when the event happened, in ms
 */
function runAt(runs: readonly OutcomeRecord[], at: number): OutcomeRecord | undefined {
  const run = runs.filter((each) => startOf(each.run) <= at).toSorted((a, b) => startOf(b.run) - startOf(a.run))[0];
  return run !== undefined && at <= run.at ? run : undefined;
}

/**
 * `text` on one line, cut to {@link ITEM_TEXT_MAX}. PURE.
 * @param text the text to shorten
 */
function oneLine(text: string): string {
  const line = text.replaceAll(/\s+/g, " ").trim();
  return line.length > ITEM_TEXT_MAX ? `${line.slice(0, ITEM_TEXT_MAX - 1)}…` : line;
}
