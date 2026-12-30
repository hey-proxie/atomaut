/** What can be watched, and what each kind's states mean. */
import type { WatchableKind,WatchThing } from "./kinds.types.ts";

const NUMBER = /^[1-9]\d*$/;

/** A systemd unit name, as the vocabulary's: it starts with a letter or digit so it can never be read as a flag. */
const UNIT_NAME = /^[A-Za-z0-9][A-Za-z0-9_.@-]*$/;

/** The values of a workflow run's `conclusion` (GitHub's REST schema): a run that has one has ended. */
const RUN_CONCLUSIONS = Object.freeze(["success", "failure", "cancelled", "skipped", "neutral", "timed_out", "action_required", "stale", "startup_failure"]);

/**
 * What can be watched, by the word the chairman's liaison types. `placeholder` is the vocabulary placeholder whose value IS the state; `terminal` lists the states after
 * which nothing can change (a run's are the conclusions GitHub names, so a status such as `in_progress` or a word it adds later is never taken for an end). A run is read by its
 * status while it runs and by its conclusion once it has one, so a run in progress can be watched.
 */
export const WATCHABLE: Readonly<Record<string, WatchableKind>> = Object.freeze({
  row: { id: NUMBER, placeholder: (id) => `{{issue:${id}.state}}`, label: (id) => `Row #${id}`, terminal: ["closed"], link: (repository, id) => `https://github.com/${repository}/issues/${id}` },
  pr: { id: NUMBER, placeholder: (id) => `{{pr:${id}.state}}`, label: (id) => `PR #${id}`, terminal: ["merged", "closed"], link: (repository, id) => `https://github.com/${repository}/pull/${id}` },
  run: { id: NUMBER, placeholder: (id) => `{{run:${id}.status}}`, label: (id) => `Run ${id}`, terminal: RUN_CONCLUSIONS, link: (repository, id) => `https://github.com/${repository}/actions/runs/${id}` },
  unit: { id: UNIT_NAME, placeholder: (id) => `{{unit:${id}.state}}`, label: (id) => `Unit ${id}`, terminal: [], link: null },
});

/**
 * Returns why `kind id` is not something that can be watched, or null.
 * @param kind the kind of thing
 * @param id the id of that thing
 */
export function whyNotWatchable(kind: string, id: string): string | null {
  if (!Object.hasOwn(WATCHABLE, kind)) return `"${kind}" is not something that can be watched (the kinds: ${Object.keys(WATCHABLE).join(", ")})`;
  return WATCHABLE[kind].id.test(id) ? null : `"${id}" is not the id of a ${kind}`;
}

/**
 * Splits `kind:id` into its parts.
 * @param thing the thing, as `kind:id`
 */
export function splitThing(thing: string): WatchThing {
  const at = thing.indexOf(":");
  return { kind: thing.slice(0, at), id: thing.slice(at + 1) };
}

/**
 * Returns whether nothing can change after `state`.
 * @param kind the kind of thing
 * @param state the state, as the vocabulary reads it
 */
export function isTerminal(kind: string, state: string): boolean {
  return WATCHABLE[kind].terminal.includes(state);
}
