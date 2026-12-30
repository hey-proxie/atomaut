/**
 * A check that did not finish has found nothing, so it is not a fault yet: the first miss leaves the plugin not read and runs the checks again, and the second in a row is the failure the page shows. The log takes its level from the rule of
 * repeated reads (HEY-448): information at first, an error once the checks have been late for ten minutes.
 * @module
 */
import { countMiss, forgetMisses } from "../../lib/text/misses-in-a-row.ts";
import { lateWords, MESSAGING_LATE } from "../../plugins/health-report/health-read.ts";
import type { Checked, Late } from "../../plugins/health-report/health-read.types.ts";
import type { MessagingState } from "../../plugins/management/view.types.ts";
import type { LateHeld, LateMiss, LateRules, Rerun, SecretRead } from "./late-checks.types.ts";
import type { Held, LateState } from "./plugins-api.types.ts";

/** How often the late checks of a plugin are taken to be asked again: they run when the page is read. */
const CHECKS_EVERY_MS = 60 * 60_000;

/** A page's late checks before any run: nothing missed, and no run waiting. */
export function lateStateOf(): LateState {
  let waiting: ReturnType<typeof setTimeout> | null = null;
  return { misses: new Map(), replaceRerun: (next) => {
    if (waiting !== null) clearTimeout(waiting);
    waiting = next;
  } };
}

/**
 * Counts the late checks of a run and tells the rule of repeated reads of each. A check that finished, or that this run did not ask, starts its count again.
 * A late plugin's rows are not among those `said`, on any miss: the rule of repeated reads says them, and what was said of the plugin's faults before stays as it is.
 * @param state the page's counts, changed here
 * @param checked what the run found
 * @param rules the time limit, the wait and the rule of repeated reads
 */
export function holdLate(state: LateState, checked: Checked, rules: LateRules): LateHeld {
  forgetAnswered(state, checked.late, rules);
  const first = checked.late.filter((entry) => countLate(state, entry, rules).isFirst);
  const unreadRows = new Set(first.map(({ row }) => row));
  const lateRows = new Set(checked.late.map(({ row }) => row));
  return {
    checked: { ...checked, checks: without(checked.checks, unreadRows), messagingFailure: first.some(({ name }) => name === MESSAGING_LATE) ? null : checked.messagingFailure },
    unread: first.map(({ name }) => name),
    said: without(checked.checks, lateRows),
  };
}

/** Forgets the count in `misses` of every name that is not among the `late` of a run, and tells the `reads` of `rules` that it answered. */
function forgetAnswered({ misses }: LateState, late: readonly Late[], { reads }: LateRules): void {
  const names = new Set(late.map(({ name }) => name));
  const answered = misses.keys().filter((each) => !names.has(each)).toArray();
  for (const name of answered) {
    forgetMisses(misses, name);
    reads.answered(readOf(name));
  }
}

/** What the late checks of `name` are counted under. */
const readOf = (name: string): string => `plugin-checks ${name}`;

/** The `checks` of every plugin that is not among `names`. */
const without = <T>(checks: Readonly<Record<string, T>>, names: ReadonlySet<string | null>): Readonly<Record<string, T>> => Object.fromEntries(Object.entries(checks).filter(([name]) => !names.has(name)));

/** Counts in `state` one more late run of the check called `name`, tells the `reads` of `rules` of it, with its `limitMs` and the `rerunMs` it waits, and answers the miss. */
function countLate(state: LateState, { name }: Late, { limitMs, rerunMs, reads }: LateRules): LateMiss {
  const subject = name === MESSAGING_LATE ? "the messaging plugin" : `plugin ${name}`;
  const { why, fix } = lateWords(limitMs);
  const words = { first: `${subject}: ${why}, so they are not read yet and run again in ${rerunMs / 1000} seconds`, again: `${subject} fails: ${why} (fix: ${fix})` };
  const { isFirst } = countMiss(state.misses, name, words);
  reads.missed({ key: readOf(name), words: isFirst ? words.first : words.again, undone: "a plugin's checks are not run", everyMs: CHECKS_EVERY_MS });
  return { isFirst };
}

/**
 * Arms the one timer that runs the checks again, in place of any earlier one; with no `run`, only takes the earlier one away. The timer never keeps the process alive.
 * @param state the page's late checks, whose timer is replaced
 * @param run starts the checks, or null when nothing is waiting to be read
 * @param ms how long to wait
 */
export function runAgainLater(state: LateState, run: Rerun | null, ms: number): void {
  state.replaceRerun(run === null ? null : setTimeout(run, ms).unref());
}

/**
 * The sentence the page shows for each plugin that is not read yet, by its name.
 * @param unread the late names not read yet
 * @param messaging what the project says of messaging
 * @param limitMs the check's time limit
 */
export function unreadByPlugin(unread: readonly string[], messaging: MessagingState, limitMs: number): Readonly<Record<string, string>> {
  const sentence = `Not read yet: ${lateWords(limitMs).why}. They run again within a minute.`;
  return Object.fromEntries(unread.flatMap((name) => {
    const plugin = pluginOfLate(name, messaging);
    return plugin === null ? [] : [[plugin, sentence]];
  }));
}

/** The plugin a late `name` is of: the messaging plugin the project enables for `messaging`, or none when it enables none. */
function pluginOfLate(name: string, messaging: MessagingState): string | null {
  if (name !== MESSAGING_LATE) return name;
  return messaging.provider !== null && messaging.enabled ? messaging.provider : null;
}

/**
 * What the banner of a saved secret says when the plugin's check is not read yet, or null when it is read.
 * @param held the checks run on the stored secret, or null when none are held
 * @param read the plugin, the messaging state and the time limit
 * @param read.plugin the plugin whose secret was stored
 * @param read.messaging what the project says of messaging
 * @param read.limitMs the check's time limit
 */
export function unreadSecretWords(held: Held | null, { plugin, messaging, limitMs }: SecretRead): string | null {
  const isUnread = held?.unread.some((name) => pluginOfLate(name, messaging) === plugin) === true;
  return isUnread ? `${plugin}'s check is not read yet: it did not finish within ${limitMs / 1000} seconds, and runs again within a minute.` : null;
}
