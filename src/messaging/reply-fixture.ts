/**
 * The fixtures of the reply's tests: the readers that count their calls, the harness that sends a reply through them, the ledgers it writes, and the constants the cases share.
 */
import { join } from "node:path";

import { createFakeProvider } from "./fake-provider.ts";
import { createLedger } from "./ledger.ts";
import { createReply } from "./reply.ts";
import { tmpDirForFile } from "../lib/tmp-fixture.ts";

export const NOW = Date.parse("2026-10-02T14:05:30Z");
export const STAMP = "as of 14:05Z";
export const REPO = "a11ign/a11ign";
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const PLACEHOLDERS_ONLY = "#{{pr:2881.number}} is {{pr:2881.state}}, review {{pr:2881.review}}; {{ready.count}} ready.";

export const scratch = tmpDirForFile("messaging-reply-");
let nextLedger = 0;

/**
 * Sends `text` through a fresh harness whose readers are `overrides`, and hands back the provider with what the checker returned.
 * @param overrides the readers that replace the fixture's own
 * @param text the reply to send
 */
export async function replyOver(overrides: Partial<import("./placeholders.ts").Readers>, text: string) {
  const { reply, provider } = harness(overrides);
  return { provider, result: (await reply.send(text)) };
}

/**
 * @param overrides the readers that replace the fixture's own
 * @param options the settings of the reply
 * @param options.maxText the most characters the reply may hold
 */
export function harness(overrides: Partial<import("./placeholders.ts").Readers> = {}, { maxText }: { maxText?: number; } = {}) {
  const provider = createFakeProvider();
  const ledger = freshLedger();
  const { readers, calls } = fixtureReaders(overrides);
  const reply = createReply({ send: (message) => provider.send(message), ledger, readers, now: () => NOW, maxText });
  return { provider, ledger, reply, calls };
}

/** A ledger in the scratch directory, at a path no other ledger of this file takes. */
export function freshLedger() {
  return createLedger({ path: join(scratch, `ledger-${nextLedger += 1}.jsonl`), now: () => NOW });
}

/**
 * Fixture readers that count their calls. `overrides` replace a reader whole, so a case can make one throw or return nothing.
 * They are deliberately partial: fleet, gate and release exist only where a case passes them in `overrides`.
 * @param overrides the readers that replace the fixture's own
 */
export function fixtureReaders(overrides: Partial<import("./placeholders.ts").Readers> = {}) {
  const calls: Record<string, number> = {};
  const counted = (name: string, read: Function) => async (...args: any[]) => {
    calls[name] = (calls[name] ?? 0) + 1;
    return read(...args);
  };
  const readers = fixtureReaderTable(counted, overrides);
  return { readers, calls };
}

function fixtureReaderTable(counted: (name: string, read: Function) => (...args: any[]) => Promise<any>, overrides: Partial<import("./placeholders.ts").Readers>) {
  return ({
    issue: counted("issue", async (number: number) => ({ number, state: "open", labels: ["ready", "lane:any", "in-progress"] })),
    pr: counted("pr", async (number: number) => ({ number, state: "merged", review: "APPROVED" })),
    run: counted("run", async () => ({ conclusion: "failure" })),
    ready: counted("ready", async () => ({ count: 7 })),
    lastMerge: counted("lastMerge", async () => ({ at: NOW - (3 * HOUR + 12 * MINUTE) })),
    unit: counted("unit", async () => ({ state: "active" })),
    comment: counted("comment", async () => ({ body: "Ruled: hold.\nUntil Monday.", url: `https://github.com/${REPO}/issues/2910#issuecomment-5` })),
    ...Object.fromEntries(Object.entries(overrides).map(([name, read]) => [name, counted(name, (read))])),
  });
}
