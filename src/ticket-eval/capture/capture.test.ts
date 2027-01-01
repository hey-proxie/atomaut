/**
 * `atomaut eval capture` on a made-up ticket: a fake code host and tracker, and a state directory of its own.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import type { OutcomeRecord } from "../../ticket-mode/outcomes/index.types.ts";
import { appendOutcome, outcomesPath } from "../../ticket-mode/outcomes/outcome-record.ts";
import { evalCommand } from "../command.ts";
import { captureCase } from "./capture.ts";
import type { World, WorldAsk } from "./capture.types.ts";
import type { CaptureDependencies, PastCodeHost } from "./case.types.ts";
import { checkCase } from "./check.ts";

const KEY = "ABC-1";
const REPO = "example/app";
const PULL = `https://github.com/${REPO}/pull/7`;
const BASE = "a".repeat(40);
const FIX = "f".repeat(40);
/** Made up, and spelled in two parts so the leak scan of this file finds no key. */
const SECRET = `ghp_${"x".repeat(30)}`;
const REVIEW = "REVIEW-COMMENT: guard the empty list";
const LATER = "LATER-FIX: ABC-1 handle the empty list";
const ANSWER = "ANSWER: return early";

const diffOf = (path: string, line: string): string => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1 @@\n+${line}\n`;
const DIFF = diffOf("src/list.ts", ANSWER) + diffOf("src/list.test.ts", "HIDDEN-TEST");

const DESCRIPTION = `Fix the list. Token ${SECRET}.

## Acceptance

* an empty list prints nothing

## Time budget

2 hours`;

const brief = (readAt: string): string => `# ${KEY}: Empty list

Worker instructions.

## The ticket

https://tracker.invalid/${KEY}

Read from the tracker at ${readAt}; the ticket was last updated 2026-01-01T00:00:00.000Z.

${DESCRIPTION}

## The ticket's comments

COMMENT: also the header.

## Files from the ticket

Read every file here.

- \`/an/earlier/state/attachment-1-plan.md\`

## Steps already merged

- step 1: ${PULL}

## Where the work lands: you decide
`;

const RUN: OutcomeRecord = {
  v: 1, run: `${KEY}@1`, ticket: KEY, at: 2, model: "sonnet", effort: "medium", repos: ["app"], labels: [], prs: [PULL], rounds: [], final: "ready-pr", needsYou: 0, wallMs: 1,
  tokens: Object.fromEntries(["claude-sonnet-1", "<synthetic>"].map((id) => [id, { input: 1, output: 1, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }])),
};

const made: string[] = [];
after(() => { for (const folder of made) rmSync(folder, { recursive: true, force: true }); });


/** A state directory holding what a board saves of one ticket's run. With no `readAt`, it saved no brief, and with `isRun` false, no run record. */
function world({ readAt, isRun = true }: WorldAsk = {}): World {
  const state = mkdtempSync(join(tmpdir(), "eval-capture-"));
  made.push(state);
  const ticketDirectory = join(state, "tickets", KEY);
  mkdirSync(ticketDirectory, { recursive: true });
  writeFileSync(join(ticketDirectory, "attachment-1-plan.md"), "PLAN: guard it\n");
  if (readAt !== undefined) writeFileSync(join(ticketDirectory, "brief.md"), brief(readAt));
  if (isRun) appendOutcome(outcomesPath(state), RUN);
  const calls: string[] = [];
  const dependencies: CaptureDependencies = {
    stateDir: state, leakPatterns: [{ name: "codeword", pattern: /open sesame/ }], now: () => Date.parse("2026-03-01T00:00:00Z"),
    codeHost: fakeCodeHost(calls),
    readTicket: async () => ({ key: KEY, title: "Empty list, as edited", description: `Fixed by ${PULL}.` }) as Awaited<ReturnType<CaptureDependencies["readTicket"]>>,
  };
  return { state, ticketDirectory, dependencies, calls };
}

/** A code host that answers for pull request 7, and records in `calls` what it was asked. */
function fakeCodeHost(calls: string[]): PastCodeHost {
  const manifest = { engines: { node: ">=24" }, packageManager: "pnpm@10", scripts: { test: "x", "check:changed": "y" } };
  return {
    pullOf: (repository, number) => {
      calls.push(`pull ${repository}#${number}`);
      return { createdAt: "2026-02-01T10:00:00Z", mergedAt: "2026-02-02T10:00:00Z", startSha: BASE, diff: DIFF, comments: [{ author: "reviewer", at: "2026-02-01T11:00:00Z", path: null, body: REVIEW }] };
    },
    commitsNaming: () => [{ sha: FIX, at: "2026-02-03T00:00:00Z", message: LATER }, { sha: BASE, at: "2026-01-01T00:00:00Z", message: "ABC-1 before the merge" }],
    manifestAt: () => JSON.stringify(manifest),
  };
}

const textUnder = (folder: string): string =>
  readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8")).join("\n");

const builderOf = (folder: string) => JSON.parse(readFileSync(join(folder, "builder", "builder.json"), "utf8"));

test("a secret, a later fix and a review comment reach no file of builder/, and the later two are held out", async () => {
  const { dependencies } = world({ readAt: "2026-02-01T09:00:00.000Z" });
  const { folder, record, redactions } = await captureCase(KEY, dependencies);
  const builder = textUnder(join(folder, "builder"));
  for (const hidden of [SECRET, REVIEW, LATER, FIX, ANSWER, "HIDDEN-TEST", PULL]) assert.ok(!builder.includes(hidden), hidden);
  const heldOut = textUnder(join(folder, "held-out"));
  for (const kept of [REVIEW, LATER, ANSWER, PULL]) assert.ok(heldOut.includes(kept), kept);
  assert.ok(!heldOut.includes("ABC-1 before the merge"));
  assert.ok(!textUnder(folder).includes(SECRET));
  assert.ok(redactions > 0);
  assert.match(readFileSync(join(folder, "held-out", "tests.diff"), "utf8"), /HIDDEN-TEST/);
  assert.doesNotMatch(readFileSync(join(folder, "held-out", "tests.diff"), "utf8"), /ANSWER/);
  assert.deepEqual(record.incomplete, []);
  assert.equal(record.ticketSource, "as-started");
});

test("a case holds the ticket as saved at the start, its acceptance, the pre-work commit, the settings, budgets and check recipe", async () => {
  const { dependencies, calls } = world({ readAt: "2026-02-01T09:00:00.000Z" });
  const { folder } = await captureCase(KEY, dependencies);
  assert.deepEqual(builderOf(folder), {
    ticket: { key: KEY, title: "Empty list" }, acceptance: "## Acceptance\n\n* an empty list prints nothing", repository: REPO, preWorkCommit: BASE,
    environment: { platform: process.platform, node: ">=24", packageManager: "pnpm@10" }, provider: "anthropic", model: "sonnet", modelIds: ["claude-sonnet-1"], effort: "medium",
    budgets: { trialMinutes: 120, timeBudget: "2 hours" },
    check: { command: "pnpm install --frozen-lockfile && pnpm run check:changed", from: `package.json's "check:changed" script at ${BASE}` },
    attachments: ["attachment-1-plan.md"],
  });
  assert.match(readFileSync(join(folder, "builder", "ticket.md"), "utf8"), /COMMENT: also the header/);
  assert.equal(readFileSync(join(folder, "builder", "files", "attachment-1-plan.md"), "utf8"), "PLAN: guard it\n");
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.equal(statSync(join(folder, "builder", "ticket.md")).mode & 0o777, 0o600);
  assert.deepEqual(calls, [`pull ${REPO}#7`]);
});

test("a case with no saved start text is flagged, and takes nothing of today's but the text, cleared of the answer", async () => {
  const { dependencies } = world();
  const { folder, record } = await captureCase(KEY, dependencies);
  assert.equal(record.ticketSource, "as-now");
  assert.deepEqual(record.incomplete, ["ticket-as-now", "attachments-left-out", "no-acceptance-criteria"]);
  assert.match(readFileSync(join(folder, "builder", "ticket.md"), "utf8"), /as edited\n\nFixed by \[held out\]\./);
});

test("text saved after the pull request was opened is flagged, and its comments are left out", async () => {
  const { dependencies } = world({ readAt: "2026-02-01T10:30:00.000Z" });
  const { folder, record } = await captureCase(KEY, dependencies);
  assert.deepEqual([record.ticketSource, record.incomplete], ["saved-later", ["ticket-saved-later"]]);
  assert.doesNotMatch(readFileSync(join(folder, "builder", "ticket.md"), "utf8"), /COMMENT/);
});

test("a ticket with no run record and no pull request is captured with what is missing named, not filled in", async () => {
  const { dependencies } = world({ readAt: "2026-02-01T09:00:00.000Z", isRun: false });
  const { folder, record } = await captureCase(KEY, dependencies);
  assert.deepEqual(record.incomplete, ["ticket-time-unchecked", "no-pull-request", "no-pre-work-commit", "no-check-recipe", "no-merged-pull-request", "no-run-record"]);
  const builder = builderOf(folder);
  assert.deepEqual([builder.preWorkCommit, builder.check, builder.model, builder.provider], [null, null, null, null]);
});

test("a secret that survives redaction refuses the case, and nothing is left behind", async () => {
  const { state, ticketDirectory, dependencies } = world({ readAt: "2026-02-01T09:00:00.000Z" });
  writeFileSync(join(ticketDirectory, "attachment-1-plan.md"), "the words are open   sesame\n");
  await assert.rejects(captureCase(KEY, dependencies), /builder\/files\/attachment-1-plan\.md still holds a codeword/);
  assert.ok(!existsSync(join(state, "evals")));
});

test("a case is captured once, and a key that is none names no folder", async () => {
  const { dependencies } = world({ readAt: "2026-02-01T09:00:00.000Z" });
  await captureCase(KEY, dependencies);
  await assert.rejects(captureCase(KEY, dependencies), /is there already/);
  await assert.rejects(captureCase("../ABC-1", dependencies), /is not a ticket key/);
});

test("the split follows from the key alone", async () => {
  const first = await captureCase(KEY, world().dependencies);
  const again = await captureCase(KEY, world({ readAt: "2026-02-01T09:00:00.000Z" }).dependencies);
  assert.equal(first.record.split, again.record.split);
});

test("capture --check lists what is missing and held out, by key or folder", async () => {
  const { dependencies } = world();
  const printed: string[] = [];
  const run = (...argv: string[]) => evalCommand(["capture", ...argv], (text) => { printed.push(text); }, () => dependencies);
  assert.equal(await run(KEY), 0);
  assert.equal(await run("--check", KEY), 0);
  assert.equal(await run("--check", join(dependencies.stateDir, "evals", "cases", KEY)), 0);
  assert.equal(printed[1], printed[2]);
  assert.ok(printed[0].endsWith(printed[1]));
  assert.match(printed[1], /^ABC-1: (development|holdout) set, ticket as-now\nfor the builder: builder\.json, ticket\.md\nheld out: later-fixes\.json, merged\.diff/);
  assert.match(printed[1], /- ticket-as-now: no text was saved at the start/);
  await assert.rejects(async () => await run(), /capture needs one ticket key/);
  await assert.rejects(async () => await run("--check", "ABC-2"), /REFUSED/);
});

test("capture --check refuses a case whose builder folder was given a secret or the answer", async () => {
  const { dependencies } = world({ readAt: "2026-02-01T09:00:00.000Z" });
  const { folder } = await captureCase(KEY, dependencies);
  writeFileSync(join(folder, "builder", "ticket.md"), `see ${PULL}, open sesame\n`);
  assert.throws(() => checkCase(folder, dependencies.leakPatterns), /builder\/ticket\.md holds a codeword\nbuilder\/ticket\.md holds https:/);
});

test("an email address, an assigned password and a private key are redacted, and a redacted hidden test is flagged", async () => {
  const { dependencies } = world({ readAt: "2026-02-01T09:00:00.000Z" });
  const key = `-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----`;
  const pullOf: PastCodeHost["pullOf"] = (...asked) => ({ ...dependencies.codeHost.pullOf(...asked), diff: diffOf("src/a.test.ts", "mail someone@corp.io password=hunter2hunter2") });
  const ticket = join(dependencies.stateDir, "tickets", KEY);
  writeFileSync(join(ticket, "attachment-1-plan.md"), key);
  const { folder, record } = await captureCase(KEY, { ...dependencies, codeHost: { ...dependencies.codeHost, pullOf } });
  const all = textUnder(folder);
  for (const hidden of ["someone@corp.io", "hunter2hunter2", "MIIabc"]) assert.ok(!all.includes(hidden), hidden);
  assert.deepEqual(record.incomplete, ["held-out-redacted"]);
});
