/** no-token: declaredGhAccount -- the code host is the fake one and the host declaration is the test's own, so no `gh` account is read. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { answerAfterReplyBy, BOARD } from "./pool-checks-reply-fixture.ts";

const WORKERS = "x-workers[bot]";

const app = (slug: string) => ({ mode: "github-apps", appId: "1", keyPath: `/scratch/${slug}.pem`, slug });

/** A copy of the fixture host whose scheduler and workers are two Apps. The host declaration is read once per process, on first use, so it is laid before any test runs. */
function appHost(): string {
  const fixture = JSON.parse(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8")) as Record<string, unknown>;
  const path = join(temporaryDirectoryForFile("unrelated-reply-host-"), "host.json");
  writeFileSync(path, JSON.stringify({ ...fixture, github: { identity: { scheduler: app("x-scheduler"), workers: app("x-workers") } } }));
  return path;
}
process.env.ATOMAUT_HOST = appHost();

test("HEY-256: the workers' App saying the failure is unrelated reruns the failed job once", async () => {
  assert.deepEqual(await answerAfterReplyBy(WORKERS), { reruns: 1, step: "rerun", rerunFor: "reply" });
});

test("HEY-256: the same words by another account rerun nothing", async () => {
  const { reruns } = await answerAfterReplyBy("x-reviewer[bot]");
  assert.equal(reruns, 0);
});

test("HEY-256: the board's own login still counts where the workers are another App", async () => {
  const { reruns } = await answerAfterReplyBy(BOARD);
  assert.equal(reruns, 1);
});
