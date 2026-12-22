/**
 * Split out of `src/engineer-route.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  GUARD_DECISIONS, isWindowTooSmall, LARGE_ROW_FILES, LARGEST_ROW_FILES, recordWindowTooSmall,
  regionSize, routeCostEvents, MECHANICAL_DATA, DEBUGGING_DATA, routeCostReading,
  ROUTE_COSTLIER_THAN_FALLBACK, routeEngineer, SCORE_LEVEL_DATA, SMALL_ROW_FILES,
  SUBSYSTEMS_DATA, windowOf, windowReadings, windowReportLines, type RouteRow, type Routed,
} from "./engineer-route.ts";
import { ABSENT_ROUTING, type RoutingDeclaration } from "./project-config.ts";
import { tmpDir } from "./lib/tmp-fixture.ts";
import { routesForStarts, spawnClaimer, type RouteKey } from "./wake/release-line-and-seats.ts";
import {
  AUTOCOMPACT_WINDOW_TOKENS, HAIKU_AUTOCOMPACT_WINDOW_TOKENS, HAIKU_MODEL_ID,
  LARGE_WINDOW_TOKENS, LARGEST_WINDOW_TOKENS,
} from "./worker-profile.ts";

import {
  CHOICE, FOUR_FILES, JEV, MERGED, ON, ROW_REF, SECRET_BODY_TEXT, WINDOW_ON, at, bodyOf, choose,
  files, isOutcomeLine, outcomeOf, postedQuestions, reply, rig, routeReply, rowOf, run, sizedBy,
  violation, withTriage, withoutProbabilities,
} from "./engineer-route.test.support.ts";
import type { Given } from "./engineer-route.test.support.ts";

test("an agent: label DECIDES BEFORE the route map (PR review, 2026-12-06): a claude cost rung never shadows the product a row names, on the first tracker's row or a keyed one's", () => {
  const rung = { route: "sonnet/high", via: "fallback", why: "x", profile: null } as const;
  const routes = new Map<RouteKey, Routed>([[20, rung], ["other#21", rung]]);
  const readRow = (row: number, key = "") => {
    const first = row === 20 && key === "";
    const keyed = row === 21 && key === "other";
    if (!first && !keyed) throw new Error(`unexpected read of ${row}#${key}`);
    return { labels: ["ready", first ? "agent:codex/gpt-5.6-luna" : "agent:opencode/local/qwen3-coder-30b"], body: bodyOf() };
  };
  const claimer = spawnClaimer({ routes, readRow });
  const codex = claimer.tier?.({ row: 20, branch: "b", worktree: "w", launchDir: "l" });
  assert.deepEqual([codex?.kind, codex?.model, codex?.effort], ["codex", "gpt-5.6-luna", "high"], "the label names the product; the route sitting in the map for that row is not consulted for it");
  const opencode = claimer.tier?.({ row: 21, key: "other", branch: "b", worktree: "w", launchDir: "l" });
  assert.deepEqual([opencode?.kind, opencode?.model], ["opencode", "local/qwen3-coder-30b"], "a keyed row's agent: label is read from ITS OWN tracker");
});

test("an agent: label beside tier:haiku AND a haiku route is the contradiction a person must resolve (PR review, 2026-12-06): neither Haiku nor any route's profile starts", () => {
  const dir = tmpDir("engineer-route-agent-haiku-");
  const switchPath = join(dir, "on.json");
  writeFileSync(switchPath, '{ "enabled": true }');
  const haikuRung = { route: "haiku/high", via: "override", why: "tier:haiku",
    profile: { kind: "claude", model: HAIKU_MODEL_ID, effort: "high", why: "x", autocompactWindow: HAIKU_AUTOCOMPACT_WINDOW_TOKENS } } as const;
  const claimer = spawnClaimer({ routes: new Map([[30, haikuRung]]), switchPath,
    readRow: () => ({ labels: ["ready", "agent:codex/gpt-5.6-luna", "tier:haiku"], body: bodyOf() }) });
  assert.equal(claimer.tier?.({ row: 30, branch: "b", worktree: "w", launchDir: "l" }), null,
    "agentTierProfile refuses the contradiction and the ordinary profile starts -- the switch is ON and the map holds a Haiku rung, and neither is consulted");
});

test("a row that cannot be read gets the ORDINARY profile even with a Haiku rung in the route map: an unread row is never granted a lowering or another product (review of #2207)", () => {
  const dir = tmpDir("engineer-route-unreadable-");
  const switchPath = join(dir, "on.json");
  writeFileSync(switchPath, '{ "enabled": true }');
  const haikuRung = { route: "haiku/high", via: "override", why: "tier:haiku",
    profile: { kind: "claude", model: HAIKU_MODEL_ID, effort: "high", why: "x", autocompactWindow: HAIKU_AUTOCOMPACT_WINDOW_TOKENS } } as const;
  const routes = new Map([[50, haikuRung]]);
  const claimed = { row: 50, branch: "b", worktree: "w", launchDir: "l" };
  const unreadable = spawnClaimer({ routes, switchPath, readRow: () => { throw new Error("gh: HTTP 502"); } });
  assert.equal(unreadable.tier?.(claimed), null, "the failed read withholds the route's lowering: the ordinary profile, which is what every refused label gives");
  const readable = spawnClaimer({ routes, switchPath, readRow: () => ({ labels: ["ready"], body: bodyOf() }) });
  assert.equal(readable.tier?.(claimed)?.model, HAIKU_MODEL_ID, "the control: the same row, read, takes its route");
});

test("routesForStarts leaves an agent-labelled row OUT of the route map (PR review, 2026-12-06): no provider question is spent on a row that named its product", async () => {
  const dir = tmpDir("engineer-route-agent-unrouted-");
  const readRow = (row: number) => ({ labels: row === 40 ? ["ready", "agent:opencode/local/qwen3-coder-30b"] : ["ready"], body: bodyOf(), title: `row ${row}` });
  const routes = await routesForStarts([40, 41].map((n) => ({ causeKey: `engineers/ready-row-unclaimed/${n}` })),
    { host: withTriage(), ledgerPath: join(dir, "wake-ledger"), readRow, projectDir: dir });
  assert.deepEqual([...routes.keys()], [41], "the agent row is absent; the plain row is routed");
  assert.equal(routes.get(41)?.route, "sonnet/medium");
});

test("the outcome line reads `route <route> via <via> (<why>)`, and what <why> says is the reason for each via: jev, fallback, refused, override", async () => {
  // jev, every answer given: the answers that composed the route.
  const given = rig({ triage: JEV, switches: ON });
  assert.equal((await routeEngineer(rowOf(), given.deps)).via, "jev");
  assert.equal(outcomeOf(given), "route haiku/high window 130k via jev (the provider's probabilities: P(mechanical=yes)=0.975, P(subsystems=yes)=0.025, P(debugging=yes)=0.025, P(score<=3)=0.980) [fallback would be sonnet/medium]");
  // jev, one distribution not given: the line names it and why, and the route is what the rest compose (Haiku/high: score 2 is size enough, mechanical is not a gate, #4902).
  const held = rig({ triage: JEV, switches: ON, body: withoutProbabilities(reply({}), "mechanical") });
  assert.equal((await routeEngineer(rowOf(), held.deps)).route, "haiku/high");
  assert.match(outcomeOf(held), /^route haiku\/high window 130k via jev \(the provider's probabilities: P\(mechanical=yes\)=not given \(the answer carried no readable probabilities\), P\(subsystems=yes\)=0\.025, .*\) \[fallback would be sonnet\/medium\]$/);
  // fallback: the provider's failure, never the fallback rule's own "a small row".
  const failed = rig({ triage: JEV, switches: ON });
  failed.deps.fetch = (async () => ({ ok: false, status: 422, json: async () => ({}) })) as unknown as typeof fetch;
  const fell = await routeEngineer(rowOf(), failed.deps);
  assert.deepEqual([fell.route, fell.via], ["sonnet/medium", "fallback"]);
  assert.equal(outcomeOf(failed), "route sonnet/medium window 200k via fallback (the API answered HTTP 422)");
  // refused: what refused it.
  const refused = rig({ triage: JEV, switches: ON });
  await routeEngineer(rowOf({ body: bodyOf({ acceptance: null }) }), refused.deps);
  assert.equal(outcomeOf(refused), "route sonnet/high window 200k via refused (it has no Acceptance command)");
  // override: the label, and the refusal when Haiku was refused.
  const label = rig({ triage: JEV, switches: ON });
  await routeEngineer(rowOf({ labels: ["tier:haiku"] }), label.deps);
  assert.equal(outcomeOf(label), "route haiku/high window 130k via override (tier:haiku)");
  const barred = rig({ triage: JEV, switches: ON });
  await routeEngineer(rowOf({ labels: ["tier:haiku", "lane:ceo"] }), barred.deps);
  assert.match(outcomeOf(barred), /^route sonnet\/high window 200k via override \(tier:haiku was refused: .*lane:ceo/);
});

test("a route the provider did not decide: the work tick's journal line prints the same text the outcome line does", async () => {
  const rigged = rig({ triage: JEV });
  const routed = await routeEngineer(rowOf({ number: 10 }), rigged.deps);
  const written: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try {
    spawnClaimer({ routes: new Map([[10, routed]]), switchPath: undefined, readRow: () => ({ labels: ["ready"], body: bodyOf() }) }).tier?.({ row: 10, branch: "b", worktree: "w", launchDir: "l" });
  } finally { process.stderr.write = write; }
  assert.deepEqual(written, [`wake: #10 routed sonnet/medium via fallback (the use is switched off).\n`]);
  assert.equal(outcomeOf(rigged), "route sonnet/medium window 200k via fallback (the use is switched off)");
});

test("every way the provider does not decide a route puts its reason on the outcome line and in the journal's `why`: switch off, no provider, HTTP 422, a timeout, a state too large, a malformed answer", async () => {
  // `routeState` clips every field, so only a multi-byte state reaches the cap: three bytes a character fills it.
  const wide = rowOf({ title: "€".repeat(200), body: bodyOf({ region: Array.from({ length: 12 }, () => "€".repeat(120)), acceptance: "€".repeat(600), doneWhen: Array.from({ length: 8 }, () => "€".repeat(200)) }) });
  const cases: [string, ReturnType<typeof rig>, RouteRow, string][] = [
    ["switch off", rig({ triage: JEV }), rowOf(), "the use is switched off"],
    ["no provider", rig({ switches: ON }), rowOf(), "no triage provider is declared"],
    ["HTTP 422", rig({ triage: JEV, switches: ON, fetch: async () => ({ ok: false, status: 422, json: async () => ({}) }) }), rowOf(), "the API answered HTTP 422"],
    ["a timeout", rig({ triage: JEV, switches: ON, fetch: () => new Promise(() => {}) }), rowOf(), "the API timed out"],
    ["a state too large", rig({ triage: JEV, switches: ON }), wide, "the state is too large to send"],
    ["a malformed answer", rig({ triage: JEV, switches: ON, body: { answers: {} } }), rowOf(), "the API's answer was not a choice with a confidence"],
  ];
  for (const [label, rigged, row, reason] of cases) {
    const routed = await routeEngineer(row, rigged.deps);
    const outcome = rigged.log().filter(isOutcomeLine).at(-1);
    assert.equal(routed.via, "fallback", label);
    assert.equal(routed.reason, reason, label);
    assert.equal(outcome.reason, reason, `${label}: the outcome line carries it`);
    assert.equal(routed.why, reason, `${label}: the journal's why is the same text`);
    assert.equal(outcome.outcome, `route ${routed.route} window ${label === "a state too large" ? "400k (the Region names files=12 repositories=1)" : "200k"} via fallback (${reason})`, `${label}: and so is the outcome line a person reads`);
    assert.doesNotMatch(outcome.outcome, /a small row/, `${label}: the reason is the failure's, not the fallback rule's gloss`);
  }
  assert.equal(cases[4][1].calls(), 0, "the state over the cap was never sent: the outcome line is the only line that can say why");
});

test("routeCostReading reads a line with the window's reason in parentheses, and one written before the window was logged", () => {
  const withReason = (n: number) => ({ use: "model-routing", id: `row-${n}`, outcome: "route sonnet/high window 400k (Region of 12 files; the provider raised it) via jev (the provider answered: x) [fallback would be sonnet/medium]", at: n });
  const before = (n: number) => ({ use: "model-routing", id: `row-${n}`, outcome: "route sonnet/high via jev (the provider answered: x) [fallback would be sonnet/medium]", at: n });
  for (const line of [withReason, before]) {
    const reading = routeCostReading(Array.from({ length: 20 }, (_, i) => line(i)));
    assert.deepEqual(reading, { kind: "read", compared: 20, providerMean: 3, fallbackMean: 2, costlier: true });
  }
});

test("routeCostReading: the provider's last 20 routes against the fallback's -- costlier only when the MEAN is strictly above, and never before 20 comparisons", () => {
  assert.equal(GUARD_DECISIONS, 20);
  const dear = routeCostReading(run(20, "sonnet/high", "sonnet/medium"));
  assert.deepEqual(dear, { kind: "read", compared: 20, providerMean: 3, fallbackMean: 2, costlier: true });
  assert.equal((routeCostReading(run(20, "sonnet/medium", "sonnet/medium")) as { costlier: boolean }).costlier, false, "equal is not costlier");
  assert.equal((routeCostReading(run(20, "haiku/high", "sonnet/medium")) as { costlier: boolean }).costlier, false, "cheaper is not costlier");
  assert.deepEqual(routeCostReading(run(19, "sonnet/high", "sonnet/medium")), { kind: "too-few", compared: 19 }, "the control: one short of 20 says nothing");
  // Dearer on ten rows and cheaper on ten is a provider working, not a regression: the means are equal.
  const mixed = [...run(10, "sonnet/high", "sonnet/medium"), ...run(10, "haiku/high", "sonnet/medium")].map((entry, i) => ({ ...entry, id: `row-${i}` }));
  assert.equal((routeCostReading(mixed) as { costlier: boolean }).costlier, false);
});

test("routeCostReading: only the LAST 20 comparisons count, and a line with no fallback named, another use or another via is not a comparison", () => {
  // Thirty dear routes, then twenty even ones: the regression is fixed and the reading says so.
  const recovered = [...run(30, "sonnet/high", "sonnet/medium"), ...run(20, "sonnet/medium", "sonnet/medium").map((entry, i) => ({ ...entry, id: `row-${100 + i}`, at: 100 + i }))];
  assert.equal((routeCostReading(recovered) as { costlier: boolean }).costlier, false);
  assert.equal((routeCostReading([...recovered.slice(0, 30)]) as { costlier: boolean }).costlier, true, "the control: only the dear ones");
  // Nothing before #4764 carried the comparison, so a log of 20 of them is no reading, never a regression.
  assert.deepEqual(routeCostReading(run(20, "sonnet/high", null)), { kind: "too-few", compared: 0 });
  const foreign = run(20, "sonnet/high", "sonnet/medium").map((entry) => ({ ...entry, use: "wake-triage" }));
  assert.deepEqual(routeCostReading(foreign), { kind: "too-few", compared: 0 });
  const fallbackVia = run(20, "sonnet/high", "sonnet/medium").map((entry) => ({ ...entry, outcome: entry.outcome.replace("via jev", "via fallback") }));
  assert.deepEqual(routeCostReading(fallbackVia), { kind: "too-few", compared: 0 }, "a fallback route is the fallback: nothing to compare");
  assert.deepEqual(routeCostReading(["not json", null, 7]), { kind: "too-few", compared: 0 });
});

test("routeCostEvents: one ledger event per UTC day when costlier, none otherwise", () => {
  const dear = routeCostReading(run(20, "sonnet/high", "sonnet/medium"));
  const at = Date.parse("2026-10-10T09:00:00Z");
  assert.deepEqual(routeCostEvents(dear, at), [{ classKey: ROUTE_COSTLIER_THAN_FALLBACK, ref: "model-routing-vs-fallback@2026-10-10" }]);
  assert.deepEqual(routeCostEvents(dear, at + 60_000), routeCostEvents(dear, at), "the same day is the same ref, which `recordFailures` skips");
  assert.notDeepEqual(routeCostEvents(dear, at + 24 * 3_600_000), routeCostEvents(dear, at));
  assert.deepEqual(routeCostEvents(routeCostReading(run(20, "sonnet/medium", "sonnet/medium")), at), []);
  assert.deepEqual(routeCostEvents(routeCostReading(run(3, "sonnet/high", "sonnet/medium")), at), []);
});

test("#4764 DONE-WHEN 1: the guard FIRES on a fixture -- twenty provider routes at Sonnet/high where the fallback would have said Sonnet/medium raise one ledger incident, and the nineteenth does not", async () => {
  const dear = rig({ triage: JEV, switches: ON, body: reply({ debugging: "yes" }) });
  const ledger = join(dirname(dear.logPath), "failure-ledger");
  for (let n = 1; n <= GUARD_DECISIONS - 1; n++) await routeEngineer(rowOf({ number: n }), dear.deps);
  assert.equal(existsSync(ledger), false, "nineteen routes: too few to say anything");
  const twentieth = await routeEngineer(rowOf({ number: 20 }), dear.deps);
  assert.deepEqual([twentieth.route, twentieth.via], ["sonnet/high", "jev"]);
  assert.deepEqual(readFileSync(ledger, "utf8").trim().split("\n").map((line) => line.split("\t").filter((_, i) => i !== 1)), [[ROUTE_COSTLIER_THAN_FALLBACK, "model-routing-vs-fallback@1970-01-01"]]);
  await routeEngineer(rowOf({ number: 21 }), dear.deps);
  assert.equal(readFileSync(ledger, "utf8").trim().split("\n").length, 1, "a standing regression is one line a day, not one per route");
  // The log beside each provider route names the fallback's would-be route; the same fallback's own line does not (it IS the route).
  const outcomes = dear.log().filter(isOutcomeLine).map((entry) => entry.outcome as string);
  assert.ok(outcomes.length === 21 && outcomes.every((o) => o.endsWith("[fallback would be sonnet/medium]")), outcomes[0]);
});

test("the guard's control: twenty provider routes that cost what the fallback would have, or less, raise nothing -- and an unreadable log is reported, never thrown", async () => {
  const even = rig({ triage: JEV, switches: ON, body: reply({ mechanical: "no", subsystems: "no", score: 3 }) });
  const cheap = rig({ triage: JEV, switches: ON });
  for (let rowNumber = 1; rowNumber <= GUARD_DECISIONS + 1; rowNumber++) {
    assert.equal((await routeEngineer(rowOf({ number: rowNumber }), even.deps)).route, "haiku/high");
    await routeEngineer(rowOf({ number: rowNumber }), cheap.deps);
  }
  assert.equal(existsSync(join(dirname(even.logPath), "failure-ledger")), false);
  assert.equal(existsSync(join(dirname(cheap.logPath), "failure-ledger")), false);
  // A log that cannot be read says so on the diagnostic and the route still comes back.
  const said: string[] = [];
  const broken = rig({ triage: JEV, switches: ON });
  // `read` is also what the switches file is read through, so only the LOG's path fails.
  broken.deps.read = ((path: string, encoding: BufferEncoding) => { if (path === broken.logPath) throw new Error("EIO"); return readFileSync(path, encoding); }) as never;
  broken.deps.diagnostic = (line: string) => { said.push(line); };
  const routed = await routeEngineer(rowOf(), broken.deps);
  assert.equal(routed.via, "jev");
  assert.ok(said.some((line) => /route-cost guard could not read the decision log \(EIO\)/.test(line)), said.join("|"));
});

test("every score level is POSTED as an object -- a summary, its signals and examples -- the five in the order scored, and every example names a row of ours with what merged (#4752)", async () => {
  assert.equal(SCORE_LEVEL_DATA.length, 5);
  const { questions } = await postedQuestions();
  const levels: Record<string, unknown>[] = questions.score.criteria;
  assert.equal(levels.length, 5);
  SCORE_LEVEL_DATA.forEach((level, levelIndex) => {
    assert.ok(level.summary !== "" && level.signals.length >= 2 && level.examples.length >= 2, `level ${levelIndex + 1} has a summary, signals and examples`);
    assert.deepEqual(Object.keys(levels[levelIndex]), ["summary", "signals", "examples"], `level ${levelIndex + 1} is structure, not a sentence`);
    assert.equal(levels[levelIndex].summary, level.summary, `level ${levelIndex + 1} is where its position says`);
    assert.deepEqual(levels[levelIndex].signals, level.signals);
    assert.equal((levels[levelIndex].examples as string[]).length, level.examples.length);
    level.examples.forEach((example, exampleIndex) => {
      assert.match(example.row, ROW_REF);
      assert.match(example.merged, MERGED, `${example.row} says how big the merge that settled it was`);
      assert.ok(example.what !== "" && (levels[levelIndex].examples as string[])[exampleIndex].startsWith(`${example.row}: ${example.what}`), `${example.row} is sent, with what it changed`);
    });
  });
});

test("each choice is POSTED as options keyed yes and no, every option an object of `what`, `not_for` and examples, and no row is the example of both answers (#4752)", async () => {
  const { questions } = await postedQuestions();
  const data = { mechanical: MECHANICAL_DATA, subsystems: SUBSYSTEMS_DATA, debugging: DEBUGGING_DATA };
  for (const [name, options] of Object.entries(data)) {
    const criteria = questions[name].criteria;
    assert.deepEqual(Object.keys(criteria), ["yes", "no"], `${name}: the answer words are what \`decide\` checks a choice against`);
    for (const answer of ["yes", "no"] as const) {
      const option = options[answer];
      assert.deepEqual(Object.keys(criteria[answer]), ["what", "not_for", "examples"], `${name}.${answer}`);
      assert.deepEqual([criteria[answer].what, criteria[answer].not_for], [option.what, option.notFor]);
      assert.ok(option.what !== "" && option.notFor !== "" && option.examples.length >= 2, `${name}.${answer} says what it is, what it is not for, and gives examples`);
      assert.deepEqual(criteria[answer].examples.map((e: string) => e.split(":")[0]), option.examples.map((e) => e.row));
      option.examples.forEach((example) => {
        assert.match(example.row, ROW_REF);
        assert.match(example.merged, MERGED);
      });
    }
    const yes = options.yes.examples.map((e) => e.row);
    assert.deepEqual(options.no.examples.map((e) => e.row).filter((row) => yes.includes(row)), [], `${name}: a row is not a yes and a no`);
  }
});

test("CONTROLS for the schema check: a description that is a number, or a score level that is null, is the API's refusal -- so passing it is not vacuous (#4752)", () => {
  const ask = (type: string, criteria: unknown) => violation({ questions: { q: { type, instructions: "?", criteria } } });
  assert.equal(ask("choice", { yes: { what: "x", not_for: "y", examples: ["z"] }, no: null }), null, "structure, and a choice's null, are what the API takes");
  assert.equal(ask("score", [{ summary: "a", signals: ["b"] }, "c"]), null);
  assert.match(ask("choice", { yes: 3, no: "n" })!, /^q\.criteria\.yes: number is none of string, object, array, null$/);
  assert.match(ask("score", [{ summary: "a" }, null])!, /^q\.criteria\[1\]: null is none of string, object, array$/);
  assert.match(ask("score", [])!, /^q\.criteria: needs at least 1 items$/);
  assert.match(ask("score", { a: "b" })!, /^q\.criteria: object is not array$/);
});

test("the state is the row's four structured fields and never its body, beside the structured criteria (#4752)", async () => {
  const { sent } = await postedQuestions(rowOf({ body: bodyOf({ extra: `${SECRET_BODY_TEXT}\n\n` }) }));
  assert.deepEqual(Object.keys((sent as { state: object }).state), ["title", "region", "acceptance", "doneWhen"]);
  assert.ok(!JSON.stringify(sent).includes(SECRET_BODY_TEXT));
});

test("fallbackWindow, one case per cut-off: files under LARGE_ROW_FILES keep 200k, LARGE_ROW_FILES takes 400k, LARGEST_ROW_FILES takes 600k", () => {
  assert.equal(sizedBy(files(LARGE_ROW_FILES - 1)), AUTOCOMPACT_WINDOW_TOKENS);
  assert.equal(sizedBy(files(LARGE_ROW_FILES)), LARGE_WINDOW_TOKENS);
  assert.equal(sizedBy(files(LARGEST_ROW_FILES - 1)), LARGE_WINDOW_TOKENS);
  assert.equal(sizedBy(files(LARGEST_ROW_FILES)), LARGEST_WINDOW_TOKENS);
  assert.equal(sizedBy(["src/"]), AUTOCOMPACT_WINDOW_TOKENS, "one directory counts as four files, under the cut-off");
  assert.equal(sizedBy(["src/", "lib/"]), LARGE_WINDOW_TOKENS, "two directories count as eight");
});

test("fallbackWindow, one case per repository cut-off: one repository keeps its size, two take 400k, three take 600k, and a bare path is the first repository", () => {
  assert.equal(sizedBy(["atomaut:src/a.ts", "atomaut:src/b.ts"]), AUTOCOMPACT_WINDOW_TOKENS);
  assert.equal(sizedBy(["src/a.ts", "atomaut:src/b.ts"]), LARGE_WINDOW_TOKENS);
  assert.equal(sizedBy(["src/a.ts", "atomaut:src/b.ts", "nvda-worker:src/c.ts"]), LARGEST_WINDOW_TOKENS);
  assert.equal(regionSize(bodyOf({ region: ["src/a.ts", "atomaut:src/b.ts"] })).repositories, 2);
});

test("provider ABSENT: a large Region still gets its window, the route's profile carries it, and the outcome line says how it was sized", async () => {
  const rigged = rig();
  const routed = await routeEngineer(rowOf({ body: bodyOf({ region: files(LARGE_ROW_FILES) }) }), rigged.deps);
  assert.deepEqual([routed.route, windowOf(routed), routed.profile?.autocompactWindow, routed.profile?.model], ["sonnet/high", LARGE_WINDOW_TOKENS, LARGE_WINDOW_TOKENS, "sonnet"]);
  assert.equal(outcomeOf(rigged), `route sonnet/high window 400k (the Region names files=${LARGE_ROW_FILES} repositories=1) via fallback (no triage provider is declared)`);
  const medium = await routeEngineer(rowOf({ body: bodyOf({ region: files(SMALL_ROW_FILES) }) }), rig().deps);
  assert.deepEqual([medium.route, windowOf(medium)], ["sonnet/medium", AUTOCOMPACT_WINDOW_TOKENS], "the control: a small row keeps today's window");
  const ordinaryRow = await routeEngineer(rowOf({ body: bodyOf({ region: files(SMALL_ROW_FILES + 1) }) }), rig().deps);
  assert.deepEqual([ordinaryRow.route, ordinaryRow.profile], ["sonnet/high", null], "and a sonnet/high row at the ordinary window is still no profile at all");
});

test("a provider answer moves the window ONLY at or over the floor, and only with its own switch on", async () => {
  const body = bodyOf({ region: files(LARGE_ROW_FILES) });
  const withSwitch = async (switches: string, given: Given) => routeEngineer(rowOf({ body }), rig({ triage: JEV, switches, body: reply({ mechanical: "no", debugging: "yes", ...given }) }).deps);
  const up = await withSwitch(WINDOW_ON, { subsystems: "yes" });
  assert.equal(windowOf(up), LARGEST_WINDOW_TOKENS, "subsystems answered yes at 0.95 raises 400k one rung");
  assert.match(up.windowWhy ?? "", /raised it from 400k/);
  // The negative control: the same answer, under the floor, is a fallback value of `yes` that must NOT count.
  const low = await withSwitch(WINDOW_ON, { subsystems: "yes", low: "subsystems" });
  assert.equal(windowOf(low), LARGE_WINDOW_TOKENS);
  assert.match(low.windowWhy ?? "", /kept it at 400k \(not given, so left out: subsystems: .*under the floor/);
  // The same answer with the window's switch off: the routing is asked, the window is the Region's.
  assert.equal(windowOf(await withSwitch(ON, { subsystems: "yes" })), LARGE_WINDOW_TOKENS);
  // Down needs BOTH answers: a small score alone does not, the two together do, and never below the ordinary window.
  assert.equal(windowOf(await withSwitch(WINDOW_ON, { subsystems: "no", score: 3 })), LARGE_WINDOW_TOKENS);
  assert.equal(windowOf(await withSwitch(WINDOW_ON, { subsystems: "no", score: 2 })), AUTOCOMPACT_WINDOW_TOKENS);
  const small = await routeEngineer(rowOf(), rig({ triage: JEV, switches: WINDOW_ON, body: reply({ mechanical: "no", debugging: "yes", subsystems: "no", score: 1 }) }).deps);
  assert.equal(windowOf(small), AUTOCOMPACT_WINDOW_TOKENS, "a small row is never taken below today's window");
  // A failed provider leaves the Region's window and says it is the provider's failure.
  const failed = rig({ triage: JEV, switches: WINDOW_ON });
  failed.deps.fetch = (async () => ({ ok: false, status: 422, json: async () => ({}) })) as unknown as typeof fetch;
  const fell = await routeEngineer(rowOf({ body }), failed.deps);
  assert.deepEqual([fell.via, windowOf(fell), fell.reason], ["fallback", LARGE_WINDOW_TOKENS, "the API answered HTTP 422"]);
});

test("a Haiku route is clamped to its ceiling whatever the Region's size or the provider says", async () => {
  const wide = bodyOf({ region: files(LARGEST_ROW_FILES) });
  const label = await routeEngineer(rowOf({ labels: ["tier:haiku"], body: wide }), rig({ triage: JEV, switches: WINDOW_ON }).deps);
  assert.deepEqual([label.route, windowOf(label)], ["haiku/high", HAIKU_AUTOCOMPACT_WINDOW_TOKENS]);
  assert.match(label.windowWhy ?? "", /held to the ceiling of claude-haiku-5-5/);
  const composed = await routeEngineer(rowOf({ body: wide }), rig({ triage: JEV, switches: WINDOW_ON, body: reply({}) }).deps);
  assert.deepEqual([composed.route, windowOf(composed)], ["haiku/high", HAIKU_AUTOCOMPACT_WINDOW_TOKENS]);
  const small = await routeEngineer(rowOf({ labels: ["tier:haiku"] }), rig().deps);
  assert.equal(small.windowWhy, undefined, "the control: a Haiku row at its own window has nothing to explain");
});

test("windowReadings and windowReportLines: the last route line per row, its verdict and outcome, grouped by route and window against the store's compactions", () => {
  const at = 1;
  const line = (id: string, outcome: string) => ({ use: "model-routing", id, outcome, at });
  const lines = [line("row-1", "route sonnet/high window 200k via fallback (x)"), line("row-1", "route sonnet/high window 400k (the Region names files=9 repositories=1) via jev (y)"),
    line("row-2", "route sonnet/high window 400k via jev (y)"), line("row-2", "merged-first-pass"), line("row-3", "route haiku/high window 130k via override (tier:haiku)"),
    line("row-3", "window too small: 3 compactions at 130k"), { use: "wake-triage", id: "row-9", outcome: "route sonnet/high window 200k via jev (z)", at }, { garbage: true }];
  const readings = windowReadings(lines);
  assert.deepEqual(readings.map((r) => [r.row, r.route, r.windowK, r.outcome, r.tooSmall]),
    [[1, "sonnet/high", 400, null, false], [2, "sonnet/high", 400, "merged-first-pass", false], [3, "haiku/high", 130, null, true]]);
  const facts = new Map([[1, { compactions: 3, costUsd: 4 }], [2, { compactions: 0, costUsd: 1.5 }]]);
  assert.deepEqual(windowReportLines(readings, facts), [
    "haiku/high window 130k: 1 rows (0 in the store), compactions 0 (most in one row 0), cost $0.00, too small 1, outcomes no outcome recorded 1",
    "sonnet/high window 400k: 2 rows (2 in the store), compactions 3 (most in one row 3), cost $5.50, too small 1, outcomes no outcome recorded 1, merged-first-pass 1"]);
  assert.deepEqual([isWindowTooSmall({ compactions: 2, costUsd: 0 }), isWindowTooSmall({ compactions: 3, costUsd: 0 }), isWindowTooSmall(undefined)], [false, true, false]);
});

test("recordWindowTooSmall appends one outcome line beside the route's, which windowReadings then reads as the verdict", async () => {
  const rigged = rig();
  await routeEngineer(rowOf({ number: 77, body: bodyOf({ region: files(LARGE_ROW_FILES) }) }), rigged.deps);
  recordWindowTooSmall(77, { window: "400k", compactions: 3 }, rigged.deps);
  assert.deepEqual(windowReadings(rigged.log()).map((x) => [x.row, x.windowK, x.tooSmall]), [[77, 400, true]]);
});

test("#4904 DONE-WHEN 1: a Haiku/high pick at P=0.55 routes Haiku over a Sonnet/medium fallback, and at 0.45 it does not -- the cheaper threshold is 0.5", async () => {
  const taken = await choose(rowOf(), routeReply(at("haiku/high", 0.55)));
  assert.deepEqual([taken.routed.route, taken.routed.via, taken.routed.profile?.model], ["haiku/high", "jev", HAIKU_MODEL_ID]);
  const under = await choose(rowOf(), routeReply(at("haiku/high", 0.45)));
  assert.deepEqual([under.routed.route, under.routed.via, under.picked?.because, under.picked?.pick, under.picked?.ran], ["sonnet/medium", "fallback", "low-confidence", "haiku/high", "sonnet/medium"]);
  assert.match(under.routed.reason!, /needs P >= 0\.5/);
});

test("#4904 DONE-WHEN 1: a Sonnet/high pick at P=0.6 over a Sonnet/medium fallback takes the fallback, and at 0.7 it is taken -- the dearer threshold is 0.7", async () => {
  const held = await choose(rowOf(), routeReply(at("sonnet/high", 0.6)));
  assert.deepEqual([held.routed.route, held.routed.via, held.picked?.because], ["sonnet/medium", "fallback", "low-confidence"]);
  assert.equal((await choose(rowOf(), routeReply(at("sonnet/high", 0.69)))).routed.route, "sonnet/medium", "the boundary: 0.69 is under it");
  const taken = await choose(rowOf(), routeReply(at("sonnet/high", 0.7)));
  assert.deepEqual([taken.routed.route, taken.routed.via, taken.picked?.because], ["sonnet/high", "jev", "jev"]);
  // And the cheaper pick over a Sonnet/high fallback is the mirror: 0.5 takes it where the dearer would not.
  assert.equal((await choose(FOUR_FILES(), routeReply(at("sonnet/medium", 0.5)))).routed.route, "sonnet/medium");
});

test("#4904 the thresholds are config values: a declaration's 0.8 for dearer and 0.3 for cheaper moves where each pick stands", async () => {
  const routing = { ...CHOICE, cheaperMinP: 0.3, dearerMinP: 0.8 };
  assert.equal((await choose(rowOf(), routeReply(at("haiku/high", 0.45)), { routing })).routed.route, "haiku/high");
  assert.equal((await choose(rowOf(), routeReply(at("sonnet/high", 0.75)), { routing })).routed.route, "sonnet/medium");
  assert.equal((await choose(rowOf(), routeReply(at("sonnet/high", 0.8)), { routing })).routed.route, "sonnet/high");
});

test("#4904 DONE-WHEN 1: an off-list answer is the fallback with the reason invalid-option -- a route nobody configured, and a configured one this project left out", async () => {
  const off = await choose(rowOf(), { answers: { ...reply({}).answers, route: { type: "choice", choice: "opus/max", confidence: 0.99, probabilities: { "opus/max": 0.99 } } } });
  assert.deepEqual([off.routed.route, off.routed.via, off.picked?.because, off.picked?.pick], ["sonnet/medium", "fallback", "invalid-option", null]);
  const noHaiku = { ...CHOICE, routes: ["sonnet/medium", "sonnet/high"] as RoutingDeclaration["routes"] };
  const left = await choose(rowOf(), routeReply(at("haiku/high", 0.9)), { routing: noHaiku });
  assert.deepEqual([left.routed.route, left.picked?.because], ["sonnet/medium", "invalid-option"], "Haiku is not an option of this project's question");
  assert.deepEqual(Object.keys((left.rigged.sent[0] as { questions: { route: { criteria: object } } }).questions.route.criteria), ["sonnet/medium", "sonnet/high"]);
  assert.equal((await choose(rowOf(), routeReply(at("haiku/high", 0.9)))).routed.route, "haiku/high", "the control: the same reply under all three routes is taken");
});

test("#4904 DONE-WHEN 1: no provider leaves the fallback unchanged, in either mode, and the provider is asked zero times", async () => {
  for (const routing of [CHOICE, ABSENT_ROUTING]) {
    const off = rig();
    const routed = await routeEngineer(FOUR_FILES(), { ...off.deps, routing });
    assert.deepEqual([routed.route, routed.via, routed.profile], ["sonnet/high", "fallback", null], routing.question);
    assert.equal(off.calls(), 0);
    assert.equal(outcomeOf(off), "route sonnet/high window 200k via fallback (no triage provider is declared)" + (routing.question === "choice" ? " [pick none; ran sonnet/high; because fallback; P not given; 0ms]" : ""));
  }
  const failed = rig({ triage: JEV, switches: ON, throws: true });
  assert.equal((await routeEngineer(rowOf(), { ...failed.deps, routing: CHOICE })).route, "sonnet/medium", "a failed call is the fallback, never Haiku");
});

test("#4904 DONE-WHEN 1: tier:sonnet-high beats Jev, tier:sonnet-medium too, and the provider is not asked; two labels give the dearer", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: routeReply(at("haiku/high", 0.95)) });
  const deps = { ...rigged.deps, routing: CHOICE };
  const high = await routeEngineer(rowOf({ labels: ["ready", "tier:sonnet-high"] }), deps);
  assert.deepEqual([high.route, high.via, high.profile], ["sonnet/high", "override", null]);
  const medium = await routeEngineer(FOUR_FILES(), { ...deps }).then(() => routeEngineer({ ...FOUR_FILES(), labels: ["tier:sonnet-medium"] }, deps));
  assert.deepEqual([medium.route, medium.via, medium.profile?.effort], ["sonnet/medium", "override", "medium"]);
  const both = await routeEngineer(rowOf({ labels: ["tier:haiku", "tier:sonnet-high"] }), deps);
  assert.equal(both.route, "sonnet/high");
  assert.equal(rigged.calls(), 1, "only the unlabelled FOUR_FILES row was asked");
  assert.equal((await routeEngineer(rowOf({ labels: ["tier:haiku"] }), deps)).route, "haiku/high", "tier:haiku is still every project's");
  // The control: a label for a route this project did not configure is no label.
  const noHaiku = { ...CHOICE, routes: ["sonnet/medium", "sonnet/high"] as RoutingDeclaration["routes"] };
  const ignored = await routeEngineer(rowOf({ labels: ["tier:haiku"] }), { ...rigged.deps, routing: noHaiku });
  assert.notEqual(ignored.via, "override");
});

test("#4904 DONE-WHEN 1: a refused row is not lowered by a label -- tier:sonnet-medium, tier:sonnet-high and tier:haiku each give Sonnet/high with the refusal, and the provider is not asked", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: routeReply(at("haiku/high", 0.95)) });
  const refused: Partial<RouteRow>[] = [{ labels: ["lane:ceo"] }, { labels: ["needs:chairman"] }, { body: bodyOf({ region: [".github/workflows/ci.yml"] }) }, { body: bodyOf({ acceptance: null }) }];
  for (const label of ["tier:sonnet-medium", "tier:sonnet-high", "tier:haiku"]) {
    for (const over of refused) {
      const row = rowOf({ ...over, labels: [...(over.labels ?? []), label] });
      const routed = await routeEngineer(row, { ...rigged.deps, routing: CHOICE });
      assert.deepEqual([routed.route, routed.via, routed.profile], ["sonnet/high", "override", null], `${label} ${JSON.stringify(over)}`);
      assert.match(routed.reason!, new RegExp(`^${label} was refused`));
    }
  }
  assert.equal(rigged.calls(), 0);
});
