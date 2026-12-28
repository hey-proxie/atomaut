/**
 * Uses only fakes: no network call is made and no key is read.
 * A red main's own order wakes without asking anyone, and any other order sent while main is red is asked.
 * A chairman direction always wakes without asking anyone.
 * A repeat digests only when the same seat was delivered that cause within the hour.
 * The hold is composed on P(informational only), so "asks nothing of this seat" alone no longer holds an order.
 * A provider's own reading that main is red or that a chairman direction is given wakes the order, whatever the other answers say.
 * An outcome line is written only when a held order was delivered and is offered again to the same seat within 24 hours, the last instant included.
 * A held order still undelivered, a wake delivered outright, and an order offered to another seat write no outcome line.
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";

import type { AskedFacts } from "./triage-route.types.ts";
import { digestShareByDay, formatDigestShare } from "./triage-route-program.ts";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const made: string[] = [];
after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });

const askedAt = (at: number, { held }: Pick<AskedFacts, "held">) => JSON.stringify({ asked: { at, causeKey: "k", session: "ceo", triage: { route: held ? "digest" : "wake", via: "jev" }, held } });
const FIRST_DAY = Date.UTC(2026, 9, 9, 12);
const NEXT_DAY = FIRST_DAY + 24 * HOUR;
const many = (at: number, asked: number, held: number) => Array.from({ length: asked }, (_, i) => askedAt(at + i, { held: i < held }));

test("the digest share is read per UTC day, and a day under 5% over at least 50 asks is an incident line", () => {
  const log = [...many(FIRST_DAY, 810, 63), ...many(NEXT_DAY, 530, 7)].join("\n");
  const reading = digestShareByDay(log);
  assert.deepEqual(reading.days.map((d) => [d.day, d.asked, d.held, d.incident]), [["2026-10-09", 810, 63, false], ["2026-10-10", 530, 7, true]]);
  assert.equal(reading.unreadable, 0);
  const text = formatDigestShare(reading);
  assert.match(text, /2026-10-09 {2}63 of 810 {2}7\.8%/);
  assert.match(text, /LEDGER INCIDENT: 2026-10-10 wake-triage digest share 1\.3% \(7 of 530 asks\) is under 5\.0%\./);
  assert.equal(text.split("\n").filter((line) => line.startsWith("LEDGER INCIDENT")).length, 1, "CONTROL: the healthy day prints no incident");
});

test("a day needs 50 asks to be an incident, 5% itself is not under, and a line it cannot read is counted and named", () => {
  assert.equal(digestShareByDay(many(FIRST_DAY, 49, 0).join("\n")).days[0].incident, false, "49 asks with none held is too few to say");
  assert.equal(digestShareByDay(many(FIRST_DAY, 50, 0).join("\n")).days[0].incident, true);
  assert.equal(digestShareByDay(many(FIRST_DAY, 100, 5).join("\n")).days[0].incident, false, "exactly 5% is not under 5%");
  assert.equal(digestShareByDay(many(FIRST_DAY, 100, 4).join("\n")).days[0].incident, true);
  const messy = [...many(FIRST_DAY, 50, 0), "{not json", JSON.stringify({ asked: { causeKey: "no-time" } }), JSON.stringify({ delivered: ["k"], at: FIRST_DAY, carrier: "c" })].join("\n");
  const reading = digestShareByDay(messy);
  assert.deepEqual([reading.days[0].asked, reading.unreadable], [50, 2], "a delivered line is not an ask, and the two unreadable lines are counted");
  assert.match(formatDigestShare(reading), /2 line\(s\) could not be read/);
  assert.equal(formatDigestShare(digestShareByDay("")), "No asked orders in the triage digest log.");
});
