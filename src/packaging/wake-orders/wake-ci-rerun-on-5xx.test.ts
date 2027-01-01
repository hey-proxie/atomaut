/**
 * agent-org#1217 (follow-up to #1180): THE TICK RERUNS A REQUIRED CHECK RED ON A GITHUB 5xx, once, through the ticket port, and writes one `checks rerun on 5xx` ledger line.
 *
 * `ci-rerun-on-5xx.test.ts` holds the decider. This file reaches it from its real caller (`withCiFailureClass`) and holds the two port functions it uses (`redRunOfHead`,
 * `rerunFailedJobsOf`). The flag ships OFF, so each ON case has its OFF twin: OFF is today's tick, the same `gh` reads and the same order, with no write.
 *
 * The host file is set before the import below, which resolves the declaration at import, and the host declares no provider.
 */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import type { Check, FakeGhAnswers } from "./wake-ci-rerun-on-5xx.types.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "wake-ci-rerun-5xx-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
mkdirSync(join(PROJECT, "node_modules", "left-pad"), { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
const { redRunOfHead, rerunFailedJobsOf } = await import("../../ticket-port/ci-reads.ts");

const REPO = "a11ign/a11ign";
const SHA = "abcdef12".padEnd(40, "0");
const LOG_5XX = "ok 1 - setup\n##[error]gh: Server Error (HTTP 502)\n";
const RERUN_CALL = `run rerun 555 --failed -R ${REPO}`;

const check = (conclusion = "failure"): Check => ({ name: "ts", conclusion, details_url: `https://github.com/${REPO}/actions/runs/555/job/666` });

/**
 * A fake `gh`: answers by the first key its arguments contain, records every call, and throws what `refuse` says for a call it contains.
 * @param opts the answers to give, each optional
 * @param opts.checks the check runs on the head
 * @param opts.refuse the part of a call that makes GitHub refuse it
 */
function host({ checks = [check()], refuse }: FakeGhAnswers = {}) {
  const asked: string[] = [];
  const answers: Record<string, unknown> = {
    [`repos/${REPO}/pulls/77`]: { head: { sha: SHA, ref: "agent/x-77" } },
    [`commits/${SHA}/check-runs`]: { check_runs: checks },
    "actions/runs/555": { name: "CI", run_attempt: 1 },
    "actions/jobs/666/logs": LOG_5XX,
    "actions/runs?": { workflow_runs: [] },
    "run rerun": "",
  };
  const gh = (arguments_: string[]) => {
    const line = arguments_.join(" ");
    asked.push(line);
    if (refuse !== undefined && line.includes(refuse)) throw new Error("HTTP 403: Resource not accessible by integration");
    const key = Object.keys(answers).find((k) => line.includes(k));
    if (key === undefined) throw new Error(`unexpected gh ${line}`);
    const answer = answers[key];
    return typeof answer === "string" ? answer : JSON.stringify(answer);
  };
  return { gh, asked };
}

test("the port: `redRunOfHead` is `null` for a head that moved, no red, or a red that is no Actions job; `rerunFailedJobsOf` writes exactly the row's command and throws on a refusal", () => {
  assert.equal(redRunOfHead(REPO, { number: 77, head8: "99999999" }, host().gh), null);
  const successGh = host({ checks: [check("success")] }).gh;
  assert.equal(redRunOfHead(REPO, { number: 77, head8: "abcdef12" }, successGh), null);
  assert.equal(redRunOfHead(REPO, { number: 77, head8: "abcdef12" }, host({ checks: [{ name: "vercel", conclusion: "failure", details_url: "https://vercel.com/x" }] }).gh), null);
  const world = host();
  rerunFailedJobsOf(REPO, 555, world.gh);
  assert.deepEqual(world.asked, [`api -H Cache-Control: no-cache repos/${REPO}/actions/runs/555 --jq .conclusion`, RERUN_CALL]);
  assert.throws(() => rerunFailedJobsOf(REPO, 555, host({ refuse: "run rerun" }).gh), /HTTP 403/);
});
