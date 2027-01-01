/** HEY-639: a real gate is told apart from advice, a disabled check, a rule that needs judgment and a name that matches a check that does not. */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { Enforcer, Entry, Verdict } from "./audit.types.ts";
import { entryFor, fixtureRepository } from "./fixture.test.support.ts";
import { auditInstructions } from "./instruction-audit.ts";

const lint = (id: string, rule: string, sample: string): Entry => entryFor(id, { kind: "lint", rule, file: "src/a.js", sample, job: "lint", command: "pnpm run lint" });
const testTitled = (id: string, title: string, file = "src/a.test.ts"): Entry => entryFor(id, { kind: "test", file, title, job: "suite" });
const ciJob = (id: string, job: string): Entry => entryFor(id, { kind: "ci-job", job, command: `pnpm run ${job}` });

async function classesOf(entries: readonly Entry[], files: Record<string, string> = {}): Promise<Record<string, string>> {
  const { verdicts } = await auditInstructions(fixtureRepository(entries, files));
  return Object.fromEntries(verdicts.map(({ id, class: ruleClass }) => [id, ruleClass]));
}

const noteOf = (verdicts: readonly Verdict[], id: string): string => verdicts.find((verdict) => verdict.id === id)?.note ?? "";

test("HEY-639: a lint rule is enforced only at error, and only when it reports the entry's sample", async () => {
  assert.deepEqual(await classesOf([
    lint("error", "no-debugger", "debugger;"),
    lint("warn", "no-var", "var a = 1;"),
    lint("off", "no-eval", "eval('1');"),
    lint("absent", "no-with", "debugger;"),
    lint("matching-name", "no-debugger", "const a = 1;"),
    entryFor("job-no-gate", { kind: "lint", rule: "no-debugger", file: "src/a.js", sample: "debugger;", job: "extra", command: "pnpm run extra" }),
  ]), { "error": "enforced", "warn": "unenforced", "off": "unenforced", "absent": "unenforced", "matching-name": "uncertain", "job-no-gate": "unenforced" });
});

test("HEY-639: a lint rule that eslint-suppressions.json excuses a file from holds only in part", async () => {
  const suppressions = JSON.stringify({ "src/old.js": { "no-debugger": { count: 1 } } });
  assert.deepEqual(await classesOf([lint("error", "no-debugger", "debugger;")], { "eslint-suppressions.json": suppressions }), { error: "partially enforced" });
});

test("HEY-639: a test is enforced only when it exists, is not skipped and is in the suite's include list", async () => {
  assert.deepEqual(await classesOf([
    testTitled("runs", "holds"),
    testTitled("skip-modifier", "left out"),
    testTitled("skip-option", "turned off"),
    testTitled("skipped-suite", "inside it"),
    testTitled("conditional", "on some hosts"),
    testTitled("unread-options", "options elsewhere"),
    testTitled("spread-options", "options spread"),
    testTitled("timed", "only timed"),
    testTitled("no-such-title", "holds nothing"),
    testTitled("outside-suite", "holds", "other/b.test.ts"),
    testTitled("excluded", "holds", "src/excluded/c.test.ts"),
    testTitled("skips-itself", "skips itself"),
    testTitled("sometimes", "registered sometimes"),
    testTitled("short-circuit", "registered by a short circuit"),
    testTitled("skips-by-name", "skips itself by name"),
    entryFor("job-not-needed", { kind: "test", file: "src/a.test.ts", title: "holds", job: "extra" }),
    testTitled("no-such-file", "holds", "src/gone.test.ts"),
  ]), {
    "runs": "enforced", "skip-modifier": "unenforced", "skip-option": "unenforced", "skipped-suite": "unenforced",
    "conditional": "uncertain", "unread-options": "uncertain", "spread-options": "uncertain", "timed": "enforced", "no-such-title": "uncertain", "outside-suite": "uncertain", "excluded": "uncertain", "skips-itself": "uncertain", "sometimes": "uncertain", "short-circuit": "uncertain", "skips-by-name": "uncertain", "job-not-needed": "uncertain", "no-such-file": "uncertain",
  });
});

test("HEY-639: a CI job is enforced only when the required job needs it and reads its result, and its failure is not let through", async () => {
  assert.deepEqual(await classesOf([
    ciJob("needed", "lint"),
    ciJob("not-needed", "extra"),
    ciJob("failure-ignored", "soft"),
    ciJob("result-unread", "unread"),
    ciJob("conditional", "drafts"),
    ciJob("no-such-job", "missing"),
    ciJob("failure-not-ignored", "strict"),
  ]), { "needed": "enforced", "not-needed": "unenforced", "failure-ignored": "unenforced", "result-unread": "unenforced", "conditional": "partially enforced", "no-such-job": "uncertain", "failure-not-ignored": "enforced" });
});

test("HEY-639: a refusal holds in part, on its one path, and only when the real function refuses the example", async () => {
  assert.deepEqual(await classesOf([
    entryFor("hook", { kind: "hook", command: "gh pr merge 1" }),
    entryFor("hook-allows", { kind: "hook", command: "gh pr view 1" }),
    entryFor("pr-open", { kind: "pr-open", command: "--draft" }),
    entryFor("pr-open-allows", { kind: "pr-open", command: "--title x" }),
  ]), { "hook": "partially enforced", "hook-allows": "uncertain", "pr-open": "partially enforced", "pr-open-allows": "uncertain" });
});

test("HEY-639: judgment needs a reason, and a known gap or break-check enforces nothing", async () => {
  assert.deepEqual(await classesOf([
    entryFor("judgment", { kind: "judgment", reason: "a reader decides what is clear" }),
    entryFor("unreasoned", { kind: "judgment" }),
    entryFor("gap", { kind: "none" }),
    entryFor("advice", { kind: "break-check" }),
    entryFor("untried", { kind: "unverifiable", reason: "it reads the checkout" }),
    entryFor("unknown", { kind: "vibes" } as unknown as Enforcer),
  ]), { "judgment": "judgment-based", "unreasoned": "uncertain", "gap": "unenforced", "advice": "unenforced", "untried": "uncertain", "unknown": "uncertain" });
});

test("HEY-639: an entry's part makes a verified check partial, and the report says which part", async () => {
  const entry = { ...ciJob("half", "lint"), part: "only the source folder" };
  const { verdicts } = await auditInstructions(fixtureRepository([entry]));
  const [verdict] = verdicts;
  assert.deepEqual([verdict.class, verdict.note, verdict.cites], ["partially enforced", "only the source folder", "`pnpm run lint`"]);
  assert.equal(verdict.runs, "CI job lint (.github/workflows/ci.yml), needed by gate");
});

test("HEY-639: a rule with no entry is listed as uncertain, and a quote its source dropped is stale, never enforced", async () => {
  const stale = ciJob("stale", "lint");
  const root = fixtureRepository([stale], { "AGENTS.md": "- Never push to main.\n\nThe job is called lint." });
  const { verdicts } = await auditInstructions(root);
  assert.deepEqual(verdicts.map(({ rule, class: ruleClass }) => [rule.text, ruleClass]), [["Never push to main.", "uncertain"], [stale.quote, "uncertain"]]);
  assert.match(noteOf(verdicts, "stale"), /^stale: /v);
});

test("HEY-639: an entry that lacks a field its kind needs reads uncertain, and the rest of the audit goes on", async () => {
  const entries = [{ ...ciJob("lacking", "lint"), enforcer: { kind: "ci-job", job: "lint" } }, ciJob("whole", "lint")];
  const { verdicts } = await auditInstructions(fixtureRepository(entries as Parameters<typeof fixtureRepository>[0]));
  assert.deepEqual(verdicts.filter(({ id }) => id !== undefined).map(({ id, class: ruleClass }) => [id, ruleClass]), [["lacking", "uncertain"], ["whole", "enforced"]]);
});

test("HEY-639: an entry classes only the rule of its own file, and one whose file is gone is stale", async () => {
  const entries = [ciJob("here", "lint"), { ...ciJob("gone", "lint"), source: "GONE.md" }];
  const { verdicts } = await auditInstructions(fixtureRepository(entries, { "sub/AGENTS.md": "- Always hold here." }));
  assert.deepEqual(verdicts.map(({ rule, class: ruleClass }) => `${rule.source} ${ruleClass}`).toSorted((a, b) => a.localeCompare(b)), ["AGENTS.md enforced", "AGENTS.md uncertain", "GONE.md uncertain", "sub/AGENTS.md uncertain"]);
});

test("HEY-639: a quote of part of a sentence holds that part, and one that only fenced code keeps is stale", async () => {
  const entries = [{ ...ciJob("part", "lint"), quote: "keep it short" }, { ...ciJob("fenced", "lint"), quote: "Never push." }];
  const root = fixtureRepository(entries, { "AGENTS.md": "- Always keep it short and tidy.\n\n```\nNever push.\n```" });
  const { verdicts } = await auditInstructions(root);
  assert.deepEqual(verdicts.map(({ id, class: ruleClass }) => [id, ruleClass]), [["part", "partially enforced"], ["fenced", "uncertain"]]);
  assert.equal(noteOf(verdicts, "part"), 'holds the quoted words only: "keep it short"');
});

test("HEY-639: an entry may quote a sentence the finder takes for no order, and is placed at its line", async () => {
  const entry = { ...ciJob("named", "lint"), quote: "The job is called lint." };
  const root = fixtureRepository([entry], { "AGENTS.md": "# Rules\n\nThe job is called lint." });
  const { verdicts } = await auditInstructions(root);
  const [verdict] = verdicts;
  assert.deepEqual([verdict.rule.line, verdict.class], [3, "enforced"]);
});

test("HEY-639: without a register every rule reads uncertain", async () => {
  const root = fixtureRepository([], { "CLAUDE.md": "- Never push." });
  rmSync(join(root, "instruction-enforcement.json"));
  const { hasRegister, verdicts } = await auditInstructions(root);
  assert.deepEqual([hasRegister, verdicts.map((verdict) => verdict.class)], [false, ["uncertain"]]);
});
