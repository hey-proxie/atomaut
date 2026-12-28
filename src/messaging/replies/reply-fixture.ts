/**
 * The fixtures of the reply's tests: the readers that count their calls, the harness that sends a reply through them, the ledgers it writes, and the constants the cases share.
 */
import { join } from "node:path";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { createLedger } from "../ledger/ledger.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import { createReply } from "./reply.ts";
import type { SendOutcome } from "./reply.types.ts";
import type { CountedRead, CountedReader, HarnessOptions } from "./reply-fixture.types.ts";


export const NOW = Date.parse("2026-10-02T14:05:30Z");
export const STAMP = "as of 14:05Z";
export const REPO = "a11ign/a11ign";
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const PLACEHOLDERS_ONLY = "#{{pr:2881.number}} is {{pr:2881.state}}, review {{pr:2881.review}}; {{ready.count}} ready.";

export const scratch = temporaryDirectoryForFile("messaging-reply-");
const ledgerNumbers = (function* countFrom() {
  let count = 1;
  while (true) yield count++;
})();

/**
 * Sends `text` through a fresh harness whose readers are `overrides`, and hands back the provider with what the checker returned.
 * @param overrides the readers that replace the fixture's own
 * @param text the reply to send
 */
export async function replyOver(overrides: Partial<import("../placeholders.types.ts").Readers>, text: string) {
  const { reply, provider } = harness({ overrides });
  return { provider, result: (await reply.send(text)) };
}

/**
 * @param options the settings of the harness
 * @param options.overrides the readers that replace the fixture's own
 * @param options.maxText the most characters the reply may hold
 */
export function harness({ overrides = {}, maxText }: HarnessOptions = {}) {
  const provider = createFakeProvider();
  const ledger = freshLedger();
  const { readers, calls } = fixtureReaders(overrides);
  const reply = createReply({ send: (message) => provider.send(message), ledger, readers, now: () => NOW, maxText });
  return { provider, ledger, reply, calls };
}

/** A ledger in the scratch directory, at a path no other ledger of this file takes. */
export function freshLedger() {
  return createLedger({ path: join(scratch, `ledger-${ledgerNumbers.next().value}.jsonl`), now: () => NOW });
}

/**
 * A send's outcome, as `reply.send` returns it.
 */


/**
 * The corrected text of a refused send, for a test that sends it again. Throws, naming the outcome it had, when the refusal offers no correction.
 * @param outcome what `reply.send` returned
 */
export function correctedOf(outcome: SendOutcome): string {
  const { corrected } = refusalOf(outcome);
  if (corrected === undefined) throw new Error("the refusal offered no corrected text");
  return corrected;
}

/**
 * A send's refusal, for a test that reads its `problems` or `corrected`. Throws, naming the outcome it had, when the send did not refuse.
 * @param outcome what `reply.send` returned
 */
export function refusalOf(outcome: SendOutcome) {
  if (outcome.outcome !== "refused") throw new Error(`the send was not refused: its outcome was ${outcome.outcome}`);
  return outcome;
}

/**
 * Fixture readers that count their calls. `overrides` replace a reader whole, so a case can make one throw or return nothing.
 * The fixture supplies no `open`, `fleet`, `gate` or `release`: a case that reads one passes it in `overrides`, and any other read of it fails by name.
 * @param overrides the readers that replace the fixture's own
 */
export function fixtureReaders(overrides: Partial<import("../placeholders.types.ts").Readers> = {}) {
  const calls: Record<string, number> = {};
  const counted = (name: string, read: CountedRead) => async (...arguments_: any[]) => {
    calls[name] = (calls[name] ?? 0) + 1;
    return Reflect.apply(read, undefined, arguments_);
  };
  const readers = fixtureReaderTable(counted, overrides);
  return { readers, calls };
}

/**
 * @param name the reader the fixture does not supply
 * @returns a reader that fails, naming the reader
 */
const unsupplied = (name: string) => async () => { throw new Error(`the fixture supplies no ${name} reader`); };

function fixtureReaderTable(counted: CountedReader, overrides: Partial<import("../placeholders.types.ts").Readers>) {
  return ({
    ...suppliedReaders(counted),
    open: unsupplied("open"),
    fleet: unsupplied("fleet"),
    gate: unsupplied("gate"),
    release: unsupplied("release"),
    ...Object.fromEntries(Object.entries(overrides).map(([name, read]) => [name, counted(name, (read))])),
  });
}

/**
 * @param counted wraps a reader so that its calls are counted
 * @returns the readers the fixture supplies
 */
function suppliedReaders(counted: CountedReader) {
  return ({
    issue: counted("issue", async (number: number) => ({ number, state: "open", labels: ["ready", "lane:any", "in-progress"] })),
    pr: counted("pr", async (number: number) => ({ number, state: "merged", review: "APPROVED" })),
    run: counted("run", async () => ({ conclusion: "failure" })),
    ready: counted("ready", async () => ({ count: 7 })),
    lastMerge: counted("lastMerge", async () => ({ at: NOW - (3 * HOUR + 12 * MINUTE) })),
    unit: counted("unit", async () => ({ state: "active" })),
    comment: counted("comment", async () => ({ body: "Ruled: hold.\nUntil Monday.", url: `https://github.com/${REPO}/issues/2910#issuecomment-5` })),
  });
}
