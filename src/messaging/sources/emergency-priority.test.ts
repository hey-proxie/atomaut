// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh` is run: the failure ledger's text and the row are fixtures, and the messenger is the fake provider
/**
 * #5032, change 4: the chairman is told, once, each time the gate honours `priority:emergency`, with the row, the incident and `ceo`'s reason.
 * THE DETECTOR is the real path from the gate's ledger line (`recordEmergencyPriority`) through this source and `createMessenger` to a provider's `sent`. Each "told nothing" test has a
 * sibling that is told in the same world but for the one thing that makes it speak.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createMessenger } from "../core.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import { createLedger } from "../ledger/ledger.ts";
import { EMERGENCY_PRIORITY } from "../watch-program.ts";
import { EMERGENCY_PRIORITY_NOT_HONOURED_KIND, FAILURE_LEDGER_FILE } from "../../failures/failure-ledger.ts";
import { recordEmergencyPriority } from "../../failures/failure-recorders.ts";
import { observeEmergencyUses, usesIn } from "./emergency-priority.ts";
import type { ApiRead, DirectoryBody, LedgerRecording } from "./emergency-priority.types.ts";

const T0 = Date.parse("2026-10-11T15:00:00Z");
const REPO = "a11ign/a11ign";
const INCIDENT = "a11ign/agent-org#889";
const ROW = { body: "## Region\n\nx\n\nIncident: a11ign/agent-org#889\nEmergency-reason: every claim is refused for want of a rule file\n" };
const readRow = async () => ROW;

async function withDirectory(body: DirectoryBody): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "emergency-priority-source-"));
  try { await body(directory); } finally { rmSync(directory, { recursive: true, force: true }); }
}

/**
 * The gate's own recorder writes the line, and the text comes back from the file it wrote.
 * @param directory the state directory the gate writes its ledger into
 * @param options the uses and misuses to record, all optional
 * @param options.honoured the uses the gate honoured, each with its number and incident
 * @param options.ignored the misuses the gate turned away, each with its actor and reason
 */
function ledgerAfter(directory: string, { honoured = [{ number: 300, incident: INCIDENT }], ignored = [] }: LedgerRecording = {}): string {
  recordEmergencyPriority({ ignored, honoured, repo: REPO, stateDir: directory, now: T0 });
  return readFileSync(join(directory, FAILURE_LEDGER_FILE), "utf8");
}

test("an honoured use is told as ONE announcement naming the row, the incident and ceo's reason, and a second tick sends nothing more", async () => withDirectory(async (directory) => {
  const text = ledgerAfter(directory);
  const asked: string[] = [];
  const provider = createFakeProvider({ capabilities: { destinations: 2 } });
  const messenger = createMessenger({ provider, ledger: createLedger({ path: join(directory, "messaging.jsonl"), now: () => T0 }), now: () => T0 });
  const tick = async () => {
    const { events } = await observeEmergencyUses({ readLedger: () => text, readRow: async ({ repo, number }) => { asked.push(`${repo}#${number}`); return ROW; }, now: () => T0 + 60_000 });
    await messenger.tick(events);
    return events.length;
  };
  assert.equal(await tick(), 1, "the source offers the use");
  assert.equal(await tick(), 1, "and offers it again: the CORE is what dedupes by key");
  assert.deepEqual(asked, [`${REPO}#300`, `${REPO}#300`]);
  assert.equal(provider.sent.length, 1, "told once");
  assert.match(provider.sent[0].text, new RegExp(`${REPO}#300`));
  assert.match(provider.sent[0].text, /a11ign\/agent-org#889/);
  assert.match(provider.sent[0].text, /every claim is refused for want of a rule file/);
  assert.equal(provider.sent[0].audience, "announcement", "to the channel, not a question in the chairman's chat");
}));

test("a use that is MISUSE, or that is a line of another class, is never announced; the same ledger with an honoured line is (positive control)", async () => withDirectory(async (directory) => {
  const misuse = ledgerAfter(directory, { honoured: [], ignored: [{ number: 301, actor: "a11ign-workers[bot]", why: "actor" }] });
  assert.match(misuse, new RegExp(EMERGENCY_PRIORITY_NOT_HONOURED_KIND), "control: the misuse line is in the ledger");
  const none = await observeEmergencyUses({ readLedger: () => misuse, readRow, now: () => T0 });
  assert.deepEqual(none, { events: [], cannotAsk: [] });
  const told = await observeEmergencyUses({ readLedger: () => ledgerAfter(directory), readRow, now: () => T0 });
  assert.equal(told.events.length, 1);
}));

test("a use older than a day is history, and an absent ledger is nothing used", async () => withDirectory(async (directory) => {
  const text = ledgerAfter(directory);
  const within = await observeEmergencyUses({ readLedger: () => text, readRow, now: () => T0 + 23 * 3_600_000 });
  assert.equal(within.events.length, 1, "control: 23 hours on it is still news");
  const beyond = await observeEmergencyUses({ readLedger: () => text, readRow, now: () => T0 + 25 * 3_600_000 });
  assert.equal(beyond.events.length, 0);
  assert.deepEqual(await observeEmergencyUses({ readLedger: () => null, readRow, now: () => T0 }), { events: [], cannotAsk: [] });
}));

test("a row that cannot be read is cannot-ask, not an announcement without the reason, and a ledger that cannot be read is cannot-ask too", async () => withDirectory(async (directory) => {
  const text = ledgerAfter(directory);
  const noRow = await observeEmergencyUses({ readLedger: () => text, readRow: async () => { throw new Error("rate limited"); }, now: () => T0 });
  assert.equal(noRow.events.length, 0);
  assert.deepEqual(noRow.cannotAsk.map((entry) => entry.reason), ["Error: rate limited"], "the reason is the source's own `describeError`");
  const noLedger = await observeEmergencyUses({ readLedger: () => { throw new Error("EACCES"); }, readRow: async () => ROW, now: () => T0 });
  assert.deepEqual([noLedger.events.length, noLedger.cannotAsk.map((entry) => entry.source)], [0, ["emergency-priority"]]);
}));

test("a row with no `Emergency-reason:` line is still told, and says so", async () => withDirectory(async (directory) => {
  const { events } = await observeEmergencyUses({ readLedger: () => ledgerAfter(directory), readRow: async () => ({ body: "no reason here" }), now: () => T0 });
  assert.match(String(events[0].text), /none given on the row/);
}));

test("`usesIn` reads the gate's own ref and skips one it does not recognise", () => {
  const text = [`emergency-priority-used\t${T0}\t${REPO}#300:${INCIDENT}`, `emergency-priority-used\t${T0}\tnot-a-ref`, `main-red\t${T0}\tabc`].join("\n");
  assert.deepEqual(usesIn(text), [{ repo: REPO, number: 300, incident: INCIDENT, at: T0 }]);
});

test("the watcher's source asks nothing of a caller whose readers name no failure ledger, and asks the ledger of one that does", async () => withDirectory(async (directory) => {
  const paths: string[] = [];
  const api: ApiRead = (path) => { paths.push(path); return ROW; };
  const context = (readers: Record<string, any>) => ({ github: { api }, repo: REPO, now: T0, summary: null, readers, history: [], releaseRepos: [], milestonesPath: null, watchReaders: undefined });
  assert.deepEqual(await EMERGENCY_PRIORITY.observe(context({})), { events: [], notes: [] });
  const text = ledgerAfter(directory);
  const told = await EMERGENCY_PRIORITY.observe(context({ readFailureLedger: () => text }));
  assert.equal(told.events.length, 1);
  assert.deepEqual(paths, [`repos/${REPO}/issues/300`]);
}));
