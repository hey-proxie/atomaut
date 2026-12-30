import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { A_WAKE, answering, asAnswered,asPredictions, BASE, DEFINITIONS, EVENTS, FROM, inOrder, made, MINUTE, SHEET, sheetOf, TO, turn, wake } from "./triage-sample.test.support.ts";
import { allocate, main } from "./triage-sample-program.ts";
import { parseArguments } from "./triage-sample-program/arguments.ts";
import { COST, drawTriageSample } from "./triage-sample-program/draw.ts";
import { scoreTriage } from "./triage-sample-program/score.ts";
import { renderPrompt, renderProvenance, renderSheet, SHOWN } from "./triage-sample-program/sheet.ts";
import { loadLabels } from "./triage-sample-program/wake-labels.ts";

/** The command on `commandArguments`, as the program runs it; a word left `undefined` is not one. */
const command = (...commandArguments: (string | undefined)[]) => inProcess(() => main(commandArguments.filter((argument) => argument !== undefined)));
const run = (...commandArguments: string[]) => command(...commandArguments);
after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });

/** A scratch directory named by `prefix`, removed after the run, holding the fixture's events as its store file; returns that file's path. */
function storeWith(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  made.push(directory);
  const store = join(directory, "events.ndjson");
  writeFileSync(store, `${EVENTS.map((event) => JSON.stringify(event)).join("\n")}\n`);
  return store;
}

test("allocate: places are conserved, capped at what a cause has, and the same counts give the same places", () => {
  const counts = new Map([["a", 500], ["b", 40], ["c", 1], ["d", 2]]);
  const sum = (quota: Map<string, number>) => quota.values().reduce((total, n) => total + n, 0);
  const quota = allocate(counts, 100);
  assert.deepEqual([...quota].toSorted(inOrder), [["a", 90], ["b", 8], ["c", 1], ["d", 1]]);
  assert.equal(sum(quota), 100, "all 100 places are used");
  assert.deepEqual([...allocate(counts, 100)], [...quota], "the same counts, the same places");
  const large = allocate(counts, 400);
  assert.equal(sum(large), 400);
  assert.deepEqual([large.get("c"), large.get("d")], [1, 2]);
  for (const [cause, places] of large) assert.ok(places >= 1 && places <= counts.get(cause), `${cause}: 1 <= ${places} <= ${counts.get(cause)}`);
  assert.deepEqual(allocate(new Map([["a", 3], ["b", 4]]), 100), new Map([["a", 3], ["b", 4]]), "fewer wakes than places: all of them");
});

test("the printed row carries no order text and none of the fields a labeller could be biased by", () => {
  const sample = drawTriageSample({ ...BASE, seed: "4074" });
  for (const row of sample.rows) {
    assert.deepEqual(Object.keys(row).filter((key) => key !== "wakeId").toSorted(inOrder), [...SHOWN].toSorted(inOrder), "exactly the shown facts, plus the id that joins a label back");
    for (const hidden of ["bytes", "deliveryLagMs", "at", "row", "pr", "repo", "text", "body", "stratum"]) assert.ok(!Object.hasOwn(row, hidden), `${hidden} is not on a row`);
  }
  const sheet = renderSheet(sample);
  assert.ok(!sheet.includes("wake:"), "the sheet does not print the wake id, which carries the time");
  assert.ok(!/\b(bytes|lag|of \d+)\b/.test(sheet), "no size, lag or stratum size on the sheet");
  assert.ok(renderProvenance(sample, { seed: "4074", from: FROM, to: TO }).includes("answer-owed: 9 of 120"), "positive control: the stratum sizes ARE in the provenance, which the labeller is not given");
  assert.equal(sheet.split("\n").filter((line) => /^\s*\d+\. \[ {3}\]/.test(line)).length, 20);
  assert.ok(sheet.includes("cost $"));
});

test("a wake's cost is the sum of its own session's turns, a floor with an unpriced turn, and never 0 for no turn", () => {
  const [priced, floored, unpriced, bare, stray] = ["priced", "floored", "unpriced", "bare", "stray"].map((cause) => wake({ cause, at: MINUTE }));
  const events = [
    priced, turn({ of: priced, cost: 0.1, ordinal: 1 }), turn({ of: priced, cost: 0.25, sidechain: true, ordinal: 2 }),
    floored, turn({ of: floored, cost: 0.1, ordinal: 1 }), turn({ of: floored, cost: null, ordinal: 2 }),
    unpriced, turn({ of: unpriced, cost: null }),
    bare,
    stray, turn({ of: stray, cost: 9, session: "worker-1" }),
  ];
  const by = Object.fromEntries(drawTriageSample({ events, seed: "x", from: FROM, to: TO }).rows.map((row) => [row.cause, row.cost]));
  assert.deepEqual(by.priced, { usd: 0.35, state: COST.PRICED, turns: 2 }, "a subagent's turn is the wake's spend");
  assert.deepEqual(by.floored, { usd: 0.1, state: COST.FLOOR, turns: 2 });
  assert.deepEqual(by.unpriced, { usd: null, state: COST.UNPRICED, turns: 1 });
  assert.deepEqual(by.bare, { usd: null, state: COST.NO_TURN, turns: 0 }, "no turn is not free");
  assert.deepEqual(by.stray, { usd: null, state: COST.NO_TURN, turns: 0 }, "another session's turn under the same wake id is not this wake's");
  const sheet = renderSheet(drawTriageSample({ events, seed: "x", from: FROM, to: TO }));
  assert.ok(sheet.includes("cost >= $0.1000 (floor (a turn has no price))") && sheet.includes("cost no turn") && sheet.includes("cost not priced"));
});

test("the command prints a sheet from a store file, the same twice, and refuses without a seed", async () => {
  const store = storeWith("triage-sample-");
  const run = (...commandArguments: (string|undefined)[]) => command("--store", store, "--from", new Date(FROM).toISOString(), "--to", new Date(TO).toISOString(), "--size", "20", ...commandArguments);
  const first = await run("--seed", "4074");
  assert.equal(first.status, 0, first.stderr);
  const again = await run("--seed", "4074");
  assert.equal(again.stdout, first.stdout, "reproducible through the command");
  const other = await run("--seed", "4075");
  assert.notEqual(other.stdout, first.stdout);
  const sampleJson = await run("--seed", "4074", "--json");
  assert.equal(JSON.parse(sampleJson.stdout).rows.length, 20);
  const unseeded = await run();
  assert.equal(unseeded.status, 1);
  assert.match(unseeded.stderr, /seed is required/);
  assert.equal(parseArguments(["--seed", "s", "--to", "2026-10-08T00:00:00Z"]).from, TO - 7 * 86_400_000, "the default window is the seven days before `--to`");
});

test("an OVER-wake is not a miss: a digest row predicted wake changes the agreement and no bar", () => {
  const digest = SHEET.find((row) => row.label === "digest" && row.cause === "org-health");
  const score = scoreTriage(SHEET, answering(digest.position, "wake"));
  assert.equal(score.withExcluded.missedWakes.length, 0);
  assert.equal(score.withExcluded.agree, 99);
  assert.deepEqual(score.classes.map((one) => one.bar), scoreTriage(SHEET, asPredictions()).classes.map((one) => one.bar));
});

test("--score reads the frozen labels and the predictions file, and never the store or the sampler", async () => {
  const directory = mkdtempSync(join(tmpdir(), "triage-score-"));
  made.push(directory);
  const [store, good, bad] = ["events.ndjson", "good.json", "bad.json"].map((name) => join(directory, name));
  writeFileSync(store, "this is not json\n");
  writeFileSync(good, JSON.stringify(answering(A_WAKE.position, "digest")));
  writeFileSync(bad, JSON.stringify(asPredictions().slice(1)));
  const sampler = await run("--seed", "4074", "--store", store);
  assert.equal(sampler.status, 1, "positive control: the sampler DOES read this store, and it cannot");
  assert.match(sampler.stderr, /JSON/);
  const scored = await run("--score", good, "--store", store);
  assert.equal(scored.status, 0, scored.stderr);
  assert.match(scored.stdout, /WITHOUT them .*missed wakes 1 \(positions /);
  const scoredJson = await run("--score", good, "--json");
  assert.equal(JSON.parse(scoredJson.stdout).withoutExcluded.missedWakes.length, 1);
  const refused = await run("--score", bad);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /99 predictions for 100 rows/);
  assert.equal(refused.stdout, "", "a refused file prints no score");
  const noFile = await run("--score");
  assert.equal(noFile.status, 1, "--score without a file is refused");
  const prompt = await run("--prompt");
  assert.equal(prompt.stdout, renderPrompt(loadLabels()));
  assert.equal(readFileSync(new URL("triage-labels-4074.json", import.meta.url), "utf8").includes('"label":"wake"'), true);
});

test("the CLI: --labels scores a week-2 sheet against WEEK2_BAR and never reads the store; --labels without --score and --cause with --score are refused", async () => {
  const directory = mkdtempSync(join(tmpdir(), "triage-week2-"));
  made.push(directory);
  const rows = sheetOf(20);
  const [labels, predictions, store] = ["week2.json", "predictions.json", "events.ndjson"].map((name) => join(directory, name));
  writeFileSync(labels, JSON.stringify({ definitions: DEFINITIONS, rows }));
  writeFileSync(predictions, JSON.stringify(asAnswered(rows)));
  writeFileSync(store, "this is not json\n");
  const scored = await run("--score", predictions, "--labels", labels, "--store", store);
  assert.equal(scored.status, 0, scored.stderr);
  assert.match(scored.stdout, /per cause class \(>= 20 wake rows and no missed wake/);
  assert.match(scored.stdout, /answer-owed\s+n 20\s+wake rows 20\s+missed 0\s+candidate/);
  const frozen = await run("--score", predictions, "--store", store);
  assert.equal(frozen.status, 1, "control: without --labels the frozen 100-row sheet is read, and 20 predictions do not answer it");
  assert.match(frozen.stderr, /20 predictions for 100 rows/);
  const orphan = await run("--labels", labels, "--seed", "4187", "--store", store);
  assert.equal(orphan.status, 1);
  assert.match(orphan.stderr, /--labels reads the labels a score is read against: it needs --score/);
  const mixed = await run("--score", predictions, "--cause", "answer-owed");
  assert.equal(mixed.status, 1);
  assert.match(mixed.stderr, /--cause restricts the draw: it has no meaning with --score/);
});

test("the CLI draws only the named classes and says so in its provenance; an unknown name exits 1 with the usage", async () => {
  const store = storeWith("triage-cause-");
  const draw = ["--seed", "4074", "--store", store, "--from", "2026-10-07T00:00:00Z", "--to", "2026-10-08T00:00:00Z", "--size", "20", "--cause", "answer-owed", "--cause", "org-health"];
  const json = await run(...draw, "--json");
  assert.equal(json.status, 0, json.stderr);
  const sample = JSON.parse(json.stdout);
  assert.equal(sample.rows.length, 20);
  assert.ok(sample.rows.every((row) => ["answer-owed", "org-health"].includes(row.cause)));
  const drawn = await run(...draw);
  assert.match(drawn.stdout, /manager wakes of cause answer-owed, org-health/);
  const typo = await run("--seed", "4074", "--store", store, "--from", "2026-10-07T00:00:00Z", "--to", "2026-10-08T00:00:00Z", "--cause", "answer-owd");
  assert.equal(typo.status, 1);
  assert.match(typo.stderr, /no manager wake in the window has cause answer-owd/);
  assert.match(typo.stderr, /usage: node src\/trace\/triage\/triage-sample\.ts --seed/);
});
