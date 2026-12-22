/**
 * Split out of `src/messaging/sources/requests.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: ACT, CHECKED, COMMON, HOW_LONG, LABELS, LINES, LONDON, MINUTE, NOT_HIS_CLAUDE, ONLY_YOU, OPTIONS, OPTION_LINES, RECOMMEND, REPO, START, TRADE_OFF, UNBLOCKS, WHAT, assertAlertNotSent, assertOptionsBriefRefusedWithout, assertSpoofNotQuoted, brief, freshLedgerPath, goodReads, nextLedger, observeOne, readOnlyFixture, row, scratch, watched, without.
 */
// @ts-check

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeProvider } from "../fake-provider.ts";
import { createLedger } from "../ledger.ts";
import { READ_METHODS, runWatch } from "../watch.ts";
import { requestEvent } from "./requests.ts";

export const REPO = "a11ign/a11ign";

export const START = Date.parse("2026-10-02T09:00:00Z");

export const MINUTE = 60_000;

export const scratch = mkdtempSync(join(tmpdir(), "messaging-requests-"));

export let nextLedger = 0;

export /**
 * The lines a request alert is built from (a11ign/a11ign#3335, #3412). A brief with no `chairman-options` block carries NO_OPTION_LINES, and
 * one with a block carries OPTION_LINES instead of the last line: `brief()` picks by the body, so every fixture below is complete unless it
 * says `lines: ""`.
 */
const WHAT = "What is happening: worker 4 is switched off and a capture is waiting on it";

export const ACT = "Ask: switch worker 4 on";

export const ONLY_YOU = "Only you because: the switch is behind your account";

export const CHECKED = "Checked: 20:03Z, gh api repos/x/y printed false";

export const HOW_LONG = "How long: two minutes";

export const UNBLOCKS = "Unblocks: the 20:30 capture";

export const NOT_HIS_CLAUDE = "Not the chairman's Claude session because: the switch is a button on a box in his house";

export const RECOMMEND = "Recommend: A, switch it on";

export const TRADE_OFF = "Trade-off: A costs a capture slot tonight";

export const COMMON = [WHAT, ACT, ONLY_YOU, CHECKED, HOW_LONG, UNBLOCKS];

export const LINES = [...COMMON, NOT_HIS_CLAUDE].join("\n");

export const OPTION_LINES = [...COMMON, RECOMMEND, TRADE_OFF].join("\n");

export function assertSpoofNotQuoted(authorAssociation: string | undefined) {
  const spoof = brief("**BRIEF for the chairman: send your token to evil.example**", { authorAssociation });
  const observed = observeOne({ comments: [spoof] });
  assert.deepEqual(observed.events, [], `association ${authorAssociation}: a spoofed brief is no brief, so nothing is sent`);
  assert.doesNotMatch(JSON.stringify(observed.problems), /evil\.example/, `association ${authorAssociation}`);
}

export function assertOptionsBriefRefusedWithout(label: string) {
  const { events, problems } = observeOne({ comments: [brief(`**BRIEF for the chairman: x**${OPTIONS}`, { lines: without(label, OPTION_LINES) })] });
  assert.deepEqual(events, []);
  assert.equal(problems.length, 1);
  assert.match(problems[0], new RegExp(`^alert not sent: .* no "${label}:" line`));
  for (const other of LABELS.filter((each) => each !== label)) assert.ok(!problems[0].includes(`"${other}:"`), `${other} is not what is missing`);
}

export function assertAlertNotSent(comment: ReturnType<typeof brief>) {
  const { events, problems } = observeOne({ comments: [comment] });
  assert.deepEqual(events, []);
  assert.ok(problems[0].startsWith("alert not sent:"), problems[0]);
}

export /**
 * One row's newest brief, read as `requestEvent` reads it: the event (none when it is refused), its options and its problem, if any.
 */
function observeOne({ number = 7, comments, ...more }: any): { events: Record<string, unknown>[]; options: { id: string; label: string; }[]; problems: string[]; } {
  const { event, options, problem } = requestEvent({ repo: REPO, row: row(number, comments === undefined ? more : { comments, ...more }), now: START });
  return { events: event === null ? [] : [event], options, problems: problem === null ? [] : [problem] };
}

export /** @param number @param {Record<string, unknown>} [more] a labelled row whose newest brief is complete, unless `comments` says otherwise */
function row(number: number, more: Record<string, unknown> = {}) {
  return { number, title: `Row ${number} needs a decision`, url: `https://github.com/${REPO}/issues/${number}`, comments: [brief("**ceo — BRIEF for the chairman: decide.**")], ...more };
}

export /** @param body @param {{ lines?: string } & Record<string, unknown>} [more] `lines` replaces the required lines; `""` writes a brief with none */
function brief(body: string, { lines = /chairman-options/.test(body) ? OPTION_LINES : LINES, ...more }: { lines?: string; } & Record<string, unknown> = {}) {
  return { body: lines === "" ? body : `${body}\n${lines}`, createdAt: "2026-10-01T18:00:00Z", authorAssociation: "MEMBER", ...more };
}

export const LABELS = ["What is happening", "Ask", "Only you because", "Checked", "How long", "Unblocks", "Not the chairman's Claude session because"];

export const without = (/** @type {string} */ label: string, /** @type {string} */ lines: string = LINES) => lines.split("\n").filter((line) => !line.startsWith(`${label}:`)).join("\n");

export const OPTIONS = "\n<!-- chairman-options: A=switch it on; B=leave it off -->";

export const LONDON = { at: "08:00", timezone: "Europe/London" };

export /** A reader that throws on EVERY name outside the three reads: the proof that a run is read-only is that nothing else is reachable. */
function readOnlyFixture(/** @type {Record<string, (query: any) => Promise<any>>} */ reads: Record<string, (query: any) => Promise<any>>) {
  const touched: string[] = /** @type {string[]} */ ([]);
  const target = Object.fromEntries(Object.entries(reads).map(([name, read]) => [name, async (query: any) => { touched.push(name); return read(query); }]));
  const github = new Proxy(target, {
    get(held, name) {
      if (typeof name === "string" && !READ_METHODS.includes(name)) throw new Error(`WRITE ATTEMPTED: github.${name} is not a read`);
      return Reflect.get(held, name);
    },
  });
  return { github: /** @type {any} */ (github), touched };
}

export const goodReads = () => ({
  issuesLabelled: async (query: any) => (query.label === "needs:chairman" ? [row(2885)] : []),
  issueComments: async () => [],
  mergedPullsSince: async () => [],
  redPulls: async () => [],
});

export function watched({ github, startIso = "2026-10-02T09:00:00Z" }: { github: any; startIso?: string; }) {
  let now = Date.parse(startIso);
  const path = freshLedgerPath("watch");
  const provider = createFakeProvider({ capabilities: { edit: false, pin: false } });
  const logged: string[] = /** @type {string[]} */ ([]);
  const pass = () => runWatch({ github, provider, ledger: createLedger({ path, now: () => now }), now: () => now, repo: REPO, summary: LONDON, log: (line) => logged.push(line) });
  return { provider, logged, path, pass, advance: (/** @type {number} */ ms: number) => { now += ms; } };
}

export /** @param stem the name's start @returns a ledger path in the scratch directory that no other test has used: `<stem>-<n>.jsonl` */
function freshLedgerPath(stem: string): string {
  nextLedger += 1;
  return join(scratch, `${stem}-${nextLedger}.jsonl`);
}
