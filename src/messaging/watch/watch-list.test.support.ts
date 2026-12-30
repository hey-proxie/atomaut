import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

import { createLedger } from "../ledger/ledger.ts";
import type { StateRead } from "./watch-list.test.support.types.ts";
import type { LedgerOptions, RunStatus } from "./watch-list.types.ts";
import { createWatchList } from "./watch-list/list.ts";

export const TRACKER = "a11ign/a11ign";

/** The ref of a message the ledger took in from the chairman. */
export const MESSAGE = "45";

export const scratch = mkdtempSync(join(tmpdir(), "messaging-watch-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const ledgerNumbers = { next: 0 };

/**
 * GitHub's own two words for a run: a status while it runs, and a conclusion beside `completed` once it has one.
 * @param state the run's state, as the test moves it
 * @returns the status and the conclusion, as GitHub words them
 */
const runAsGithubSays = (state: string): RunStatus => (["queued", "in_progress", "waiting"].includes(state) ? { status: state, conclusion: null } : { status: "completed", conclusion: state });

export const clock = () => Date.parse("2026-10-04T12:00:00Z");

/**
 * @param states the states the readers answer with
 * @param options the settings of the list
 * @param options.holdsMessage whether the ledger holds the chairman's message
 */
export function listOver(states: Record<string, string>, options?: LedgerOptions) {
  const ledger = freshLedger(options);
  const fixture = world(states);
  return { ledger, fixture, watches: createWatchList({ ledger, readers: fixture.readers, now: clock }) };
}

/**
 * A ledger file of its own, holding the chairman's accepted message `MESSAGE` as the listener writes it. The clock is the test's, so a tick is a number.
 * @param options the settings of the ledger
 * @param options.holdsMessage whether the ledger holds the chairman's message
 */
export function freshLedger({ holdsMessage = true }: LedgerOptions = {}) {
  ledgerNumbers.next += 1;
  const ledger = createLedger({ path: join(scratch, `ledger-${ledgerNumbers.next}.jsonl`), now: clock });
  if (holdsMessage) ledger.append({ direction: "in", origin: "converse", messageRef: MESSAGE, updateId: 1 });
  return ledger;
}

const unused = async () => { throw new Error("not a read this test makes"); };

/**
 * The vocabulary's readers over a table of states, keyed `row:<n>`, `pr:<n>`, `run:<n>`, `unit:<name>`. A thing not in the table THROWS, as a reader that cannot answer does.
 * @param states the table of states, keyed by thing
 */
export function world(states: Record<string, string>) {
  const asked: string[] = ([]);
  const read =(thing: string): string => {
    asked.push(thing);
    if (states[thing] === undefined) throw new Error(`HTTP 404: no ${thing}`);
    return states[thing];
  };
  return { states, asked, readers: readersOver(read) };
}

/**
 * One reader for each kind of placeholder, each answering from `read`; the ones no test here makes throw.
 * @param read the state of a thing, by its key
 */
function readersOver(read: StateRead) {
  return {
    issue: async (number: number) => ({ number, state: read(`row:${number}`), labels: [] }),
    pr: async (number: number) => ({ number, state: read(`pr:${number}`), review: "none" }),
    run: async (id: number) => runAsGithubSays(read(`run:${id}`)),
    unit: async (name: string) => ({ state: read(`unit:${name}`) }),
    ready: unused, open: unused, lastMerge: unused, comment: unused, fleet: unused, gate: unused, release: unused,
  };
}
