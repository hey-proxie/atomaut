// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the one process started is this report on a store in a temporary directory; no case asks which GitHub account
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { checkKindOf } from "./check-kind.ts";
import { checkTime, renderCheckTime, main } from "./check-time-program.ts";
import type { TraceEvent } from "../store.ts";
import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";

const AT = Date.parse("2026-10-04T10:00:00Z");
const turnCount = { value: 0 };
const turn = (session: string, fields: Partial<TraceEvent>): TraceEvent => ({
  id: `turn:${turnCount.value++}`, kind: "turn", source: "transcript", at: AT, session, row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: null, ...fields,
});
const ran = (session: string, toolMs: number, ...commands: string[]) => turn(session, { toolMs, toolCall: { tools: commands.map(() => "Bash"), commands } });
const noCall = (session: string) => turn(session, { toolMs: null, toolCall: null });

/** Two measured runs and one stored before the field. */
const STORE = [
  noCall("worker-1"), ran("worker-1", 60_000, "pnpm run check:changed"), ran("worker-1", 10_000, "npm test"), ran("worker-1", 500, "git status"),
  ran("worker-2", 20_000, "npm test"), ran("worker-2", 30_000, "npm run lint", "npm test"), ran("worker-2", 5_000, "npx tsc --noEmit"),
  { ...ran("worker-2", 999_000, "npm test"), sidechain: true },
  ran("worker-3", 40_000, "npm test"), turn("worker-3", { toolMs: 7_000 }),
];

const kinds = (heads: string[]) => heads.map(checkKindOf);

test("checkKindOf classifies each kind of check, and none of another command", () => {
  assert.deepEqual(kinds(["pnpm run check:changed", "npm run check:changed"]), ["check-changed", "check-changed"]);
  assert.deepEqual(kinds(["pnpm test", "pnpm run test", "npm test", "npm run ui:test", "pnpm ui:test", "rstest run", "npx vitest", "pnpm exec rstest"]), Array.from({ length: 8 }, () => "test"));
  assert.deepEqual(kinds(["pnpm run lint", "npm run lint", "eslint src", "npx eslint --fix", "npm exec eslint"]), Array.from({ length: 5 }, () => "lint"));
  assert.deepEqual(kinds(["pnpm run typecheck", "npm run ui:typecheck", "tsc --noEmit", "npx tsc", "pnpm tsc"]), Array.from({ length: 5 }, () => "typecheck"));
  assert.deepEqual(kinds(["pnpm install", "git status", "test -f x", "npm run build", "grep check:changed AGENTS.md", "pnpm --dir ui", ""]), Array.from({ length: 7 }, () => null));
});

test("the medians are per measured run, a turn counts once toward its first check, and an unmeasured run is in no figure", () => {
  const report = checkTime(STORE);
  assert.deepEqual([report.measuredRuns, report.unmeasuredRuns], [2, ["worker-3"]]);
  assert.deepEqual(report.kinds["check-changed"], { runsWithTime: 1, medianMs: 0, p90Ms: 60_000, totalMs: 60_000 });
  assert.deepEqual(report.kinds.test, { runsWithTime: 2, medianMs: 10_000, p90Ms: 20_000, totalMs: 30_000 });
  assert.deepEqual(report.kinds.lint, { runsWithTime: 1, medianMs: 0, p90Ms: 30_000, totalMs: 30_000 });
  assert.deepEqual(report.kinds.typecheck, { runsWithTime: 1, medianMs: 0, p90Ms: 5_000, totalMs: 5_000 });
  assert.deepEqual(report.kinds.all, { runsWithTime: 2, medianMs: 55_000, p90Ms: 70_000, totalMs: 125_000 });
});

test("a turn stored before tool time was measured leaves its run unmeasured, not at zero", () => {
  assert.deepEqual(checkTime([turn("reviewer-7", {})]).unmeasuredRuns, ["reviewer-7"]);
});

test("a run none of whose turns was stored with the field is unmeasured, though no turn has a tool time", () => {
  assert.deepEqual(checkTime([turn("worker-9", { toolMs: null })]).unmeasuredRuns, ["worker-9"]);
});

test("a window keeps only its own turns", () => {
  const later = { ...ran("worker-4", 1_000, "npm test"), at: AT + 1000 };
  assert.equal(checkTime([...STORE, later], { since: AT + 1 }).kinds.all.totalMs, 1_000);
  assert.equal(checkTime([...STORE, later], { until: AT + 1 }).kinds.all.totalMs, 125_000);
});

test("with no run measured, no median and no total is given", () => {
  assert.deepEqual(checkTime([]).kinds.all, { runsWithTime: 0, medianMs: null, p90Ms: null, totalMs: null });
  assert.match(renderCheckTime(checkTime([])), /\| all \| 0 \| not derivable \| not derivable \| not derivable \|/);
});

const command = (...flags: string[]) => inProcess(() => main(flags));

test("run as a command it reads `--store`, prints the figures as text or `--json`, and names the unmeasured run", async () => {
  const store = join(temporaryDirectory("check-time-"), "events.ndjson");
  writeFileSync(store, STORE.map((event) => `${JSON.stringify(event)}\n`).join(""));
  const jsonRun = await command("--store", store, "--json");
  assert.deepEqual(JSON.parse(jsonRun.stdout), checkTime(STORE));
  const textRun = await command("--store", store);
  const text = textRun.stdout;
  assert.match(text, /Runs unmeasured \(stored before the field, or Codex\): 1: worker-3\./);
  assert.match(text, /\| all \| 2 \| 55\.0 s \| 70\.0 s \| 125\.0 s \|/);
});

test("run as a command it refuses a store that is not there and a time it cannot read", async () => {
  const missing = join(temporaryDirectory("check-time-"), "none.ndjson");
  await assert.rejects(command("--store", missing), /no trace store at/);
  await assert.rejects(command("--store", import.meta.filename, "--since", "tuesday"), /--since is not an ISO time/);
});
