/** no-token: declaredGhAccount -- the code host is the fake one and the host declaration is the test's own, so no `gh` account is read. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir, tmpDirForFile } from "../../lib/tmp-fixture.ts";
import { answerAfterReplyBy, BOARD } from "./pool-checks-reply-fixture.ts";

const WORKERS = "x-workers[bot]";

/** A copy of the fixture host whose scheduler and workers are two Apps. The host declaration is read once per process, on first use, so it is laid before any test runs. */
function appHost(): string {
  const fixture = JSON.parse(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8")) as Record<string, unknown>;
  const path = join(tmpDirForFile("unrelated-reply-host-"), "host.json");
  const app = (slug: string) => ({ mode: "github-apps", appId: "1", keyPath: `/scratch/${slug}.pem`, slug });
  writeFileSync(path, JSON.stringify({ ...fixture, github: { identity: { scheduler: app("x-scheduler"), workers: app("x-workers") } } }));
  return path;
}
process.env.ATOMAUT_HOST = appHost();

test("HEY-256: the workers' App saying the failure is unrelated reruns the failed job once", async () => {
  assert.deepEqual(await answerAfterReplyBy(WORKERS), { reruns: 1, step: "rerun", rerunFor: "reply" });
});

test("HEY-256: the same words by another account rerun nothing", async () => {
  assert.equal((await answerAfterReplyBy("x-reviewer[bot]")).reruns, 0);
});

test("HEY-256: the board's own login still counts where the workers are another App", async () => {
  assert.equal((await answerAfterReplyBy(BOARD)).reruns, 1);
});

/** The source of a script that runs the scenario with a reply by the board's own login, and prints whether `review-trust.ts` threw as it loaded and how many reruns the host was asked for. It is run in a process of its own, because modules and the host declaration are cached per process. */
function boardReplyScript(): string {
  const url = (path: string) => JSON.stringify(new URL(path, import.meta.url).href);
  return `
    const threw = await import(${url("../../review/review-trust.ts")}).then(() => false, () => true);
    const { answerAfterReplyBy, BOARD } = await import(${url("./pool-checks-reply-fixture.ts")});
    const { reruns } = await answerAfterReplyBy(BOARD);
    process.stdout.write(JSON.stringify({ threw, reruns }));
  `;
}

test("HEY-256: with no readable host declaration the board's own login still counts, and answering the checks does not throw", () => {
  const env = { ...process.env, ATOMAUT_HOST: join(tmpDir("no-host-"), "absent.json") };
  const printed = execFileSync(process.execPath, ["--input-type=module", "-e", boardReplyScript()], { env, encoding: "utf8" });
  assert.deepEqual(JSON.parse(printed.trim().split("\n").at(-1)!), { threw: true, reruns: 1 });
});
