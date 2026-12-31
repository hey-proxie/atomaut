/** How `merge-guard`'s command ends when it refuses or cannot ask: the status, and that nothing is asked or written after the reason. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { main } from "../../pulls/merge-guard.ts";
import type { HostAnswer, HostRows } from "./merge-guard-command-endings.types.ts";

const CLI = new URL("../../commands/pulls/merge-guard-cli.ts", import.meta.url);
const checkouts = copiedRepository("merge-guard-endings-", (root) => {
  fixtureGit(root, "init", "--quiet");
  return { root };
});

const ARMED = { number: 7, armed: true, headRefOid: "a".repeat(40), reviewDecision: "APPROVED" };
const RACING = {
  openPullsOfBranch: () => [ARMED],
  requiredContextsOf: () => ["gate"],
  checkRunsOfCommit: () => [{ name: "gate", status: "completed", conclusion: "success" }],
  behindByOf: () => 0,
};
const CLOSED = { pullOutcomeOf: () => ({ state: "CLOSED", mergedAt: null, closedAt: null }) };

test("no number, and a bare `--allow-claimed-close`, are CANNOT ASK with the code host asked nothing", async () => {
  for (const argv of [[], ["5", "--allow-claimed-close"]]) {
    const { status, stdout, asked } = await guard(argv, {});
    assert.deepEqual({ status, stdout, asked }, { status: 2, stdout: "", asked: [] }, argv.join(" "));
  }
});

test("a push that would race an armed, green merge is refused, and nothing is printed after the refusal", async () => {
  const { status, stdout, stderr } = await guard(["--armed-check=topic"], RACING);
  assert.equal(status, 1, stderr);
  assert.equal(stdout, "");
  assert.match(stderr, /^REFUSING: #7 is armed/);
});

test("`--reconcile` with no recorded verdict is refused after the one read, and no agreement is written", async () => {
  const { status, stdout, stderr, asked, checkout } = await guard(["--reconcile", "5"], CLOSED);
  assert.notEqual(status, 0, stderr);
  assert.equal(stdout, "");
  assert.match(stderr, /^CANNOT RECONCILE #5: /);
  assert.deepEqual(asked, ["pullOutcomeOf"]);
  assert.equal(existsSync(join(checkout, ".git", "merge-guard-agreement-log.jsonl")), false);
});

/** The command run with `argv` in an empty checkout over a code host answering `answers`, and the operations it asked. */
async function guard(argv: string[], answers: Record<string, HostAnswer>) {
  const asked: string[] = [];
  const { root: checkout } = checkouts();
  const ran = await ranOver(recordingHost(answers, asked), argv, checkout);
  return { ...ran, asked, checkout };
}

async function ranOver(host: ReturnType<typeof recordingHost>, argv: string[], checkout: string) {
  try {
    substituteCodeHost(host);
    return await inProcess(asProgram(CLI, argv, () => exitCodeOf(main)), {}, checkout);
  } finally {
    forgetActivation();
  }
}

function recordingHost(answers: Record<string, HostAnswer>, asked: string[]) {
  const host = createFakeCodeHost();
  const rows = Object.fromEntries(Object.entries({ ...host.rows, ...answers }).map(([name, member]) =>
    [name, name === "runnerWith" || typeof member !== "function" ? member : recorded(name, member as HostAnswer, asked)]));
  return { ...host, rows: rows as unknown as HostRows };
}

function recorded(name: string, member: HostAnswer, asked: string[]): HostAnswer {
  return (...words) => {
    asked.push(name);
    return member(...words);
  };
}
