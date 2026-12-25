// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no gh and no journalctl here: the lines come from blocking-impact.ts's own formatter, the allowlist is read from disk, and the ticks are text
/** The below-threshold readout is not a fault, so the shipped allowlist covers it; the episode form (`(episode open)`, at BLOCKING_MIN_ROWS rows for BLOCKING_MIN_MINUTES, recorded in the failure ledger) is an incident and is not allowed. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { holdingLines } from "../blocking-impact.ts";
import type { Episode, Holding } from "../index.types.ts";
import { loadAllowlist, normaliseLine, parseTicks, repeatingLines } from "./repeating-lines.ts";
import type { ReadoutOptions } from "./repeating-lines-blocking-impact.types.ts";

const TICKS = 40;
const TICK_MINUTES = 2;
const pad = (n: number) => String(n).padStart(2, "0");
const at = (i: number) => `2026-10-11T${pad(Math.floor((i * TICK_MINUTES) / 60))}:${pad((i * TICK_MINUTES) % 60)}:00+00:00`;
const row = (i: number, unit: string, message: string) => `${at(i)} agents ${unit}[1]: ${message}`;

/**
 * `TICKS` complete ticks each printing `line`, as `journalctl -o short-iso` would.
 * @param line the text each tick prints
 */
function ticksOf(line: string) {
  return parseTicks(Array.from({ length: TICKS }, (_, tickIndex) => [
    row(tickIndex, "systemd", "Starting a11ign-work-tick.service - a11ign: ask work-gate whether there is work..."),
    row(tickIndex, "node", line),
    row(tickIndex, "systemd", "Finished a11ign-work-tick.service - a11ign: ask work-gate whether there is work."),
  ].join("\n")).join("\n"));
}

/**
 * The line `holdingLines` prints for one holder, with its episode open when `open`. The formatter builds it, so a wording change fails the tests here rather than silently stopping the allowlist match.
 * @param holder the worker that shelves the rows
 * @param rows the numbers of the rows it shelves
 * @param options the rows it is behind and whether its episode is open
 * @param options.heldRows the rows it is behind, which the readout names
 * @param options.open true when its episode is open
 */
function readoutOf(holder: string, rows: number[], { heldRows = [], open = false }: ReadoutOptions = {}): string {
  const holdings = new Map<string, Holding>([[holder, { rows, heldRows }]]);
  const episodes: Record<string, Episode> = open ? { [holder]: { since: 0, rows, heldRows, fired: true } } : {};
  const [line] = holdingLines(holdings, { episodes, unattributed: 0 });
  return line;
}

const UNKEYED = readoutOf("worker-agent-org-741", [742, 792]);
const BEHIND = readoutOf("worker-4899", [752, 796], { heldRows: [4899] });
const BEHIND_SEVERAL = readoutOf("worker-4899", [752, 796], { heldRows: [4899, 4900] });
/** `holdingLines` prints only `#N`, so the keyed spelling is written out here; the allowlist's shelved entry covers that spelling too. */
const KEYED = "blocking-impact: worker-agent-org-741 shelves 2 rows: agent-org#742 agent-org#792";
const KEYED_BEHIND = "blocking-impact: worker-4899 shelves 2 rows behind agent-org#4899: agent-org#752 agent-org#796";
const EPISODE = readoutOf("worker-agent-org-741", [742, 792, 800, 801, 802], { open: true });
const EPISODE_BELOW = readoutOf("worker-agent-org-741", [742, 792], { open: true });
const NO_LIST = "blocking-impact: worker-agent-org-741 shelves 2 rows:";
const UNATTRIBUTED = "blocking-impact: 2 B4 shelvings name a row or pull request nobody is known to hold";

test("UNKEYED, KEYED and BEHIND readouts below the threshold are allowed by the SHIPPED allowlist", () => {
  const allow = loadAllowlist();
  const allowed = (line: string) => allow.some((a) => a.pattern.test(normaliseLine(line)));
  assert.match(UNKEYED, /^blocking-impact: worker-agent-org-741 shelves 2 rows: #742 #792$/, "the formatter's own line, for the measured holder");
  assert.ok(allowed(UNKEYED), "the unkeyed form");
  assert.ok(allowed(BEHIND), "the `behind` form, one held row");
  assert.ok(allowed(BEHIND_SEVERAL), "the `behind` form, several held rows");
  assert.ok(allowed(KEYED), "the keyed form, a row in a keyed repository");
  assert.ok(allowed(KEYED_BEHIND), "the keyed form with `behind`");
});

test("the SHIPPED allowlist does NOT allow the episode form, a line with no row list, or the unattributed line", () => {
  const allow = loadAllowlist();
  const allowed = (line: string) => allow.some((a) => a.pattern.test(normaliseLine(line)));
  assert.match(EPISODE, /\(episode open\)$/, "the formatter's own episode line, at 5 rows");
  assert.ok(!allowed(EPISODE), "the episode form is an incident and is not allowlisted");
  assert.ok(!allowed(EPISODE_BELOW), "an open episode is not allowed even at a count below 5");
  assert.ok(!allowed(NO_LIST), "`shelves N rows` with no row list is a different line");
  assert.ok(!allowed(UNATTRIBUTED), "the unattributed line is a different line");
});

test("40 ticks of the below-threshold readout are offered with an empty allowlist and not with the shipped one", () => {
  for (const line of [UNKEYED, BEHIND, KEYED, KEYED_BEHIND]) {
    assert.equal(repeatingLines({ ticks: ticksOf(line), allow: [] }).length, 1, `control: offered without the entry: ${line}`);
    assert.deepEqual(repeatingLines({ ticks: ticksOf(line), allow: loadAllowlist() }), [], `not offered with the entry: ${line}`);
  }
});

test("40 ticks of the episode form and of the no-list line are still offered with the shipped allowlist", () => {
  for (const line of [EPISODE, NO_LIST]) {
    assert.equal(repeatingLines({ ticks: ticksOf(line), allow: loadAllowlist() }).length, 1, `still offered: ${line}`);
  }
});
