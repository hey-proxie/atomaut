import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { readLedgerLines } from "../../messaging/ledger/ledger.ts";
import { defaultLedgerPath } from "../../messaging/ledger/state.ts";
import { createFakeProvider } from "../../messaging/providers/fake-provider.ts";
import { AUDIENCE } from "../../messaging/providers/provider-contract/audience.ts";
import { SecretFileRefusalError } from "../../messaging/providers/secret.ts";
import { announceReadings, NOTHING_ASKED, READING_CONFIG, renderAnnouncement, titleOf } from "./announce.ts";
import type { AnnounceSeams, HostOptions } from "./announce.types.ts";
import { PASS_RATE, readingOf } from "./reading.test.support.ts";

const NOW = Date.parse("2026-12-07T09:00:00Z");
const SECRETS = "~/.config/agent-org";
const DECLARED = { messaging: { provider: "telegram", tokenFile: `${SECRETS}/telegram-token`, chairmanFile: `${SECRETS}/chairman.json`, announcementsFile: `${SECRETS}/announcements.json` } };

/** With `declaration` as the project's, two reads of one period send nothing and say it once, and the next period is a line of its own. */
async function assertNothingSent(declaration: Record<string, unknown>): Promise<void> {
  const { provider, seams, said, built, ledger } = host({ declaration });
  await announceReadings([readingOf("2026-11-30")], seams);
  await announceReadings([readingOf("2026-11-30")], seams);
  assert.deepEqual([provider.sent.length, built.length, ledger().length], [0, 0, 0]);
  assert.deepEqual(said, ["readings: summary:reading:ci-health:2026-11-30 was not sent: messaging is not configured or is switched off"], "one line for the period, not one for each read");
  await announceReadings([readingOf("2026-12-07")], seams);
  assert.equal(said.length, 2, "the next period is a line of its own");
}

/** A host: a project checkout declaring `declaration` (the project's `.agent-org/project.json`), a home for the ledger, and what the announcer says. The provider has an announcements channel of its own unless `channel` is `false`. */
function host({ declaration = DECLARED, channel }: HostOptions = {}) {
  const home = temporaryDirectory("readings-home-");
  const checkout = temporaryDirectory("readings-checkout-");
  if (declaration !== "none") {
    mkdirSync(join(checkout, ".agent-org"), { recursive: true });
    writeFileSync(join(checkout, ".agent-org", "project.json"), JSON.stringify(declaration));
  }
  const provider = createFakeProvider({ capabilities: { destinations: channel === false ? 1 : 2 } });
  const said: string[] = [];
  const built: unknown[] = [];
  const seams: AnnounceSeams = {
    checkout, home, env: {}, now: () => NOW, say: (line) => { said.push(line); }, said: new Set(),
    providerFor: async (config) => { built.push(config); return provider as never; },
  };
  return { home, checkout, provider, said, built, seams, ledger: () => readLedgerLines(defaultLedgerPath(home, {})) };
}

test("A11-548: a reading goes once to the announcement destination, silent, and a second read of the same period sends nothing", async () => {
  const { provider, seams, ledger } = host();
  const reading = readingOf("2026-11-30");
  await announceReadings([reading], seams);
  assert.equal(provider.sent.length, 1);
  assert.equal(provider.sent[0].destination, AUDIENCE.announcement, "it was sent to the announcements channel and not to the chairman's chat");
  assert.equal(provider.sent[0].silent, true);
  assert.equal(provider.sent[0].actions?.length ?? 0, 0, "an announcement carries no buttons");
  assert.deepEqual(ledger().filter((line) => line.status === "sent").map((line) => [line.key, line.audience]), [["summary:reading:ci-health:2026-11-30", AUDIENCE.announcement]]);
  await announceReadings([reading], seams);
  await announceReadings([reading, readingOf("2026-11-30", { misses: [] })], seams);
  assert.equal(provider.sent.length, 1, "the same name and period is told once, however often it is read");
});

test("A11-548: a new period is a new announcement, and two readings with their own names are two", async () => {
  const { provider, seams } = host();
  await announceReadings([readingOf("2026-11-30"), readingOf("2026-11-30", { misses: [], over: { name: "token-cost", title: "Calls and dollars" } })], seams);
  await announceReadings([readingOf("2026-12-07")], seams);
  assert.deepEqual(provider.sent.map((each) => each.text.split("\n", 1)[0]), ["CI health, week of 2026-11-30", "Calls and dollars, week of 2026-11-30", "CI health, week of 2026-12-07"]);
});

test("A11-548: the control: with the kind declared as an ask the same reading goes to the chairman's chat, so the destination assertion above bites", async () => {
  const { provider, seams } = host();
  await announceReadings([readingOf("2026-11-30")], { ...seams, config: { kinds: { summary: { audience: AUDIENCE.ask, rowLess: "a reading is not a row" } } } });
  const reading = provider.sent.find((each) => each.text.startsWith("CI health"));
  assert.equal(reading?.destination, AUDIENCE.ask, "an ask also lists itself in the chat, so the reading's own message is the one read");
  assert.equal(READING_CONFIG.kinds.summary.audience, AUDIENCE.announcement, "the declaration the announcer sends with");
});

test("A11-548: the message is titled, carries the reading's text, ends by saying nothing is asked, and has no question mark", () => {
  const text = renderAnnouncement(readingOf("2026-11-30", { misses: [PASS_RATE], over: { text: "Is it? acme/app First-run pass rate: 72% MISSED" } }));
  assert.equal(text, `CI health, week of 2026-11-30\n\nIs it acme/app First-run pass rate: 72% MISSED\n\n${NOTHING_ASKED}`);
  assert.equal(text.includes("?"), false);
  assert.equal(renderAnnouncement(readingOf("2026-11-30", { misses: [], over: { cadenceDays: 1 } })).split("\n", 1)[0], "CI health, day of 2026-11-30");
  assert.equal(renderAnnouncement(readingOf("2026-11-30", { misses: [], over: { cadenceDays: 30 } })).split("\n", 1)[0], "CI health, period from 2026-11-30");
});

test("A11-548: a reading without a title is titled by its name", () => {
  assert.equal(titleOf({ name: "token-cost" }), "Token cost");
  assert.equal(titleOf({ name: "ci", title: "Whatever it says" }), "Whatever it says");
});

test("A11-548: with no channel declared the provider sends to the chairman's chat, as every announcement did before the channel existed", async () => {
  const { provider, seams } = host({ declaration: { messaging: { ...DECLARED.messaging, announcementsFile: undefined } }, channel: false });
  await announceReadings([readingOf("2026-11-30")], seams);
  assert.equal(provider.sent.length, 1);
  assert.equal(provider.sent[0].destination, AUDIENCE.ask);
});

test("A11-548: messaging not configured, switched off, or with no project checkout sends nothing and says so once for each reading", async () => {
  for (const declaration of [{}, { messaging: { ...DECLARED.messaging, enabled: false } }]) await assertNothingSent(declaration);
  const none = host();
  await announceReadings([readingOf("2026-11-30")], { ...none.seams, checkout: "" });
  assert.match(none.said[0], /no project checkout/);
  assert.equal(none.provider.sent.length, 0);
});

test("A11-548: a declaration that is refused, and a secret file that is refused, are one log line and never a throw", async () => {
  const bad = host({ declaration: { messaging: { ...DECLARED.messaging, tokenFile: "/etc/passwd" } } });
  await announceReadings([readingOf("2026-11-30")], bad.seams);
  assert.match(bad.said[0], /was not sent: the messaging declaration was refused: .*tokenFile/);
  const refused = host();
  await announceReadings([readingOf("2026-11-30")], { ...refused.seams, providerFor: async () => { throw new SecretFileRefusalError("/home/x/.config/agent-org/telegram-token", "it is readable by others"); } });
  assert.match(refused.said[0], /was not sent: a secret file was refused: .*readable by others/);
  const broken = host();
  await announceReadings([readingOf("2026-11-30")], { ...broken.seams, providerFor: async () => { throw new Error("the catalog could not load"); } });
  assert.match(broken.said[0], /could not tell the chairman summary:reading:ci-health:2026-11-30: the catalog could not load/);
});

test("A11-548: a provider that fails to send is one log line, written to the ledger, and the same period is tried again at the next read", async () => {
  const { provider, seams, said } = host();
  provider.failNext(new Error("telegram is down"));
  await announceReadings([readingOf("2026-11-30")], seams);
  assert.equal(provider.sent.length, 0);
  assert.match(said.join("\n"), /summary:reading:ci-health:2026-11-30 was not sent \(.*\); it is tried again at the next read/);
  await announceReadings([readingOf("2026-11-30")], seams);
  assert.equal(provider.sent.length, 1, "the failed attempt did not use the period up");
});

test("A11-548: no readings is no read of the declaration, no provider and no ledger", async () => {
  const { seams, built, home } = host({ declaration: "none" });
  await announceReadings([], seams);
  assert.deepEqual(built, []);
  assert.throws(() => readFileSync(defaultLedgerPath(home, {})), /ENOENT/);
});

test("HEY-463: a reading the hourly cap holds is not told until its digest has gone, and then it arrives whole", async () => {
  const { provider, seams } = host();
  const clock = { at: NOW };
  const capped = { ...seams, now: () => clock.at, config: { ...READING_CONFIG, rate: { hourlyCap: 1 } } };
  await announceReadings([readingOf("2026-11-30")], capped);
  const held = readingOf("2026-12-07");
  const key = "summary:reading:ci-health:2026-12-07";
  const readAfter = (ms: number) => { clock.at += ms; return announceReadings([held], capped); };
  const first = await readAfter(60_000);
  const second = await readAfter(60_000);
  assert.deepEqual([first.has(key), second.has(key)], [false, false], "not told while the cap is full, at the first read or the second");
  const told = await readAfter(3_600_000);
  assert.equal(told.has(key), true);
  const [, digest] = provider.sent;
  assert.equal(digest.text, renderAnnouncement(held));
  assert.ok(digest.text.endsWith(NOTHING_ASKED));
  assert.deepEqual([digest.destination, digest.silent, provider.sent.length], [AUDIENCE.announcement, true, 2]);
});
