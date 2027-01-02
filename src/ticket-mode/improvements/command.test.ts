/** HEY-642: `atomaut improve rank` and `list` over a state directory: they read it and write nothing. */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { saveHeld } from "../board-filing/held/held.ts";
import { appendSendBack } from "../paperwork/send-backs.ts";
import { lessonsPath, writeLessons } from "../retro/lessons-store.ts";
import { improveAnswer, proposalOf, USAGE } from "./command.ts";
import { appendLedger } from "./ledger.ts";
import { boardOf, readRankInput } from "./sources.ts";
import type { Board } from "./sources.types.ts";

const NOW = Date.parse("2026-12-29T00:00:00Z");
const AT = NOW - 86_400_000;

function board(): Board {
  const directory = temporaryDirectory("improve-");
  const hostPath = join(directory, "host.json");
  writeFileSync(hostPath, "{}");
  const stateDirectory = join(directory, "state");
  mkdirSync(stateDirectory);
  return { stateDir: stateDirectory, hostPath };
}

test("on an empty state directory rank and list say there is nothing and write no file", async () => {
  const empty = board();
  const ranked = await improveAnswer(["rank"], () => empty, { now: NOW });
  assert.match(ranked, /No repeated problem in the period\./);
  assert.doesNotMatch(ranked, /not read/);
  assert.equal(await improveAnswer(["list"], () => empty, { now: NOW }), "No attempt on record.");
  assert.deepEqual(readdirSync(empty.stateDir), []);
});

test("rank reads send-backs, the outcome log, lessons and the ledger of the state directory", async () => {
  const filled = board();
  const tickets = ["T-1", "T-2", "T-3"];
  mkdirSync(join(filled.stateDir, "tickets"));
  const record = (ticket: string) => ({
    v: 1, run: `${ticket}@${AT}`, ticket, at: AT, model: "m", effort: "high", repos: ["app"], labels: [], prs: [`https://github.com/o/app/pull/${ticket.slice(2)}`],
    rounds: [], final: "ready-pr", needsYou: 0, wallMs: 0, tokens: {},
  });
  writeFileSync(join(filled.stateDir, "tickets", "outcomes.jsonl"), tickets.map((ticket) => `${JSON.stringify(record(ticket))}\n`).join(""));
  for (const ticket of tickets) appendSendBack(filled.stateDir, { at: AT, url: `https://github.com/o/app/pull/${ticket.slice(2)}`, head: "h", kind: "code", reason: "acceptance" });
  writeLessons(filled.stateDir, "o/app", [{ id: "L1", text: "Check each criterion.", since: AT, confirmedAt: AT, runs: tickets.map((ticket) => `${ticket}@${AT}`) }]);
  appendLedger(filled.stateDir, { v: 1, kind: "start", id: "a", at: AT, fingerprint: "send-back:acceptance", patchHash: "p", base: "b", mode: "live" });
  const ranked = await improveAnswer(["rank"], () => filled, { now: NOW });
  assert.match(ranked, /send-back:acceptance: sent back: acceptance\n {3}score unknown, 3 tickets: T-1, T-2, T-3/);
  assert.match(ranked, /lesson:o\/app:L1: Check each criterion\./);
  assert.match(ranked, /human minutes unknown, review rounds unknown, cost unknown/);
  assert.match(ranked, /not again before 2027-01-27/);
  assert.match(await improveAnswer(["list"], () => filled, { now: NOW }), /a {2}2026-12-28 {2}send-back:acceptance {2}live {2}interrupted/);
});

test("HEY-656: rank says when the held shared reasons cannot be read", async () => {
  const filled = board();
  writeFileSync(join(filled.stateDir, "held-filings.json"), "not json");
  assert.match(await improveAnswer(["rank"], () => filled, { now: NOW }), /shared reasons: not read/);
});

test("HEY-656: rank lists a held shared reason, and propose refuses it before writing or asking anything", async () => {
  const filled = board();
  saveHeld(filled.stateDir, [{ id: "same-reason:P-1:timing", title: "3 places give timing as the reason", runKey: null, why: "same-reason", escalation: null, since: AT, tickets: ["T-1", "T-2", "T-3"] }]);
  assert.match(await improveAnswer(["rank"], () => filled, { now: NOW }), /cause:P-1:timing: 3 places give timing as the reason\n.*3 tickets: T-1, T-2, T-3/);
  const proposing = (): never => assert.fail("nothing is proposed, so no model is asked");
  await assert.rejects(improveAnswer(["propose", "--problem=cause:P-1:timing"], () => assert.fail("no board is read"), { now: NOW, proposing }), /propose takes no cause: problem/);
  assert.deepEqual(readdirSync(filled.stateDir), ["held-filings.json"]);
});

test("the board is that of the run's host file, else of the host's own, and names the file its prices are read from", () => {
  const { stateDir: stateDirectory, hostPath } = board();
  writeFileSync(hostPath, JSON.stringify({ stateDir: stateDirectory, clones: { app: "/abs/app" } }));
  for (const environment of [{ ATOMAUT_HOST: hostPath }, { ATOMAUT_TICKET_HOST: hostPath, ATOMAUT_HOST: "/nowhere" }]) {
    assert.deepEqual(boardOf(environment), { stateDir: stateDirectory, hostPath });
  }
});

test("prices that cannot be read are said, and the ranking is still given", async () => {
  const { stateDir: stateDirectory } = board();
  assert.match(await improveAnswer(["rank"], () => ({ stateDir: stateDirectory, hostPath: "/nowhere" }), { now: NOW }), /the price table: not read[\s\S]*No repeated problem/);
});

test("a lessons folder that cannot be listed is said, and the rest is still ranked", async () => {
  const broken = board();
  mkdirSync(join(broken.stateDir, "tickets"));
  writeFileSync(join(broken.stateDir, "tickets", "lessons"), "a file where the folder goes");
  assert.match(await improveAnswer(["rank"], () => broken, { now: NOW }), /lessons: not read[\s\S]*No repeated problem/);
});

test("a lessons file, an outcome log and a record that cannot be read are each named, and rank still answers", async () => {
  const broken = board();
  mkdirSync(join(broken.stateDir, "tickets", "retro-events.jsonl"), { recursive: true });
  writeFileSync(join(broken.stateDir, "tickets", "outcomes.jsonl"), "not json\n");
  writeLessons(broken.stateDir, "o/app", []);
  writeFileSync(lessonsPath(broken.stateDir, "o/app"), "not json");
  const ranked = await improveAnswer(["rank"], () => broken, { now: NOW });
  assert.match(ranked, /the record of runs: not read/);
  assert.match(ranked, /the outcome log: not read/);
  assert.match(ranked, /lessons of o\/app: not read/);
  assert.match(ranked, /No repeated problem/);
});

const queued = (ticket: string, at: number): string => `${JSON.stringify({ at, ticket, repos: ["app"], kind: "queued" })}\n`;

test("the tickets of a window are those with work from its start up to, and not at, its end", async () => {
  const filled = board();
  const since = NOW - 86_400_000;
  mkdirSync(join(filled.stateDir, "tickets"));
  writeFileSync(join(filled.stateDir, "tickets", "retro-events.jsonl"), [queued("T-before", since - 1), queued("T-start", since), queued("T-end", NOW)].join(""));
  const outcome = { v: 1, run: `T-outcome@${since}`, ticket: "T-outcome", at: since, model: "m", effort: "high", repos: ["app"], labels: [], rounds: [], final: "ready-pr", needsYou: 0, wallMs: 0, tokens: {} };
  writeFileSync(join(filled.stateDir, "tickets", "outcomes.jsonl"), `${JSON.stringify(outcome)}\n`);
  const { input } = await readRankInput(filled, since, NOW);
  assert.deepEqual(input.tickets.map(({ ticket }) => ticket).toSorted(compareCodeUnits), ["T-outcome", "T-start"]);
});

test("--days sets the period, from 1 to the 35 days the record keeps", async () => {
  const empty = board();
  assert.match(await improveAnswer(["rank", "--days=35"], () => empty, { now: NOW }), /2026-11-24 to 2026-12-29/);
  assert.match(await improveAnswer(["rank"], () => empty, { now: NOW }), /2026-12-01 to 2026-12-29/);
  assert.match(await improveAnswer(["rank", "--days=1"], () => empty, { now: NOW }), /2026-12-28 to 2026-12-29/);
  for (const days of ["0", "36", "1.5", "x"]) await assert.rejects(improveAnswer(["rank", `--days=${days}`], () => empty, { now: NOW }), /whole number from 1 to 35/);
});

test("publish without one id is refused by name", async () => {
  for (const argv of [["publish"], ["publish", "a", "b"]]) await assert.rejects(improveAnswer(argv, () => ({ stateDir: "/nowhere", hostPath: "/nowhere" })), /publish needs the id of one proposal/);
});

test("any other command is refused with the usage", async () => {
  for (const argv of [[], ["apply"], ["list", "x"]]) await assert.rejects(improveAnswer(argv, board, { now: NOW }), { message: USAGE });
});

const NAMED = ["--problem=send-back:acceptance", "--patch=p.patch", "--hypothesis= Fewer misses. "];

test("propose is simulated unless it says --live with a limit, and needs a problem, a patch and a hypothesis", () => {
  assert.deepEqual(proposalOf(NAMED), { fingerprint: "send-back:acceptance", patch: "p.patch", hypothesis: "Fewer misses.", days: 28, plan: null, repo: null, maxUsd: null });
  const live = proposalOf([...NAMED, "--live", "--max-usd=5", "--days=7", "--plan=a.json", "--repo=/r"]);
  assert.deepEqual([live.maxUsd, live.days, live.plan, live.repo], [5, 7, "a.json", "/r"]);
  for (const words of [["--live"], ["--max-usd=5"], ["--live", "--max-usd=0"], ["--live", "--max-usd=Infinity"]]) assert.throws(() => proposalOf([...NAMED, ...words]), /--live goes with --max-usd/);
  for (let at = 0; at < NAMED.length; at += 1) assert.throws(() => proposalOf(NAMED.toSpliced(at, 1)), /propose needs/);
  assert.throws(() => proposalOf(["--problem=a", "--patch=b", "--hypothesis=  "]), /propose needs/);
});

test("propose is handed to the board's dependencies", async () => {
  const empty = board();
  const proposing = async (given: Board) => ({ board: given, now: () => NOW, toolRoot: "/tool", evaluator: { refusal: () => "no sandbox here", run: () => Promise.reject(new Error("unused")) } });
  await assert.rejects(improveAnswer(["propose", ...NAMED], () => empty, { now: NOW, proposing }), /no sandbox here/);
});
