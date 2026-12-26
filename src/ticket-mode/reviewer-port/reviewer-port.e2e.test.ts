// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git and the clock are all injected; the one process spawned is a node that loads the gate over a host file of the test's own
/**
 * The reviewer port's reads that need a real clone or a process of their own.
 */
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { loadReviewerGate, cloneKeyForRepository, warmOrigins, realOriginRun } from "./reviewer-port.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { Clock } from "./reviewer-port.types.ts";
import assert from "node:assert/strict";
import { APP } from "./reviewer-port.test.support.ts";

test("A11-360: cloneKeyForRepository names the key a repository's clone is listed under, and the reader warmOrigins answers keeps a read origin for a while and says nothing for a path that is no clone", async () => {
  await loadReviewerGate();
  const remotes: Record<string, string> = { "/c/dotgithub": "https://github.com/a11ign/.github.git" };
  assert.equal(cloneKeyForRepository({ lab: "/c/lab", github: "/c/dotgithub" }, "a11ign/.github", (path) => remotes[path]), "github");
  assert.equal(cloneKeyForRepository({ lab: "/c/lab", github: "/c/dotgithub" }, "a11ign/missing", (path) => remotes[path]), undefined);
  const clone = temporaryDirectory("origin-of-");
  const git = (...arguments_: string[]) => execFileSync("git", ["-C", clone, ...arguments_], { encoding: "utf8", env: sandboxGitEnvironment() });
  git("init", "-q");
  git("remote", "add", "origin", "git@github.com:a11ign/.github.git");
  let clock = 1_000;
  let origin = await warmOrigins({ github: clone }, realOriginRun, () => clock);
  assert.equal(origin(clone), "git@github.com:a11ign/.github.git", "a warmed clone's origin is read");
  assert.equal(origin(join(clone, "never-warmed")), undefined, "a clone no warming asked about has no origin: the reader spawns nothing (A11-433)");
  git("remote", "set-url", "origin", "git@github.com:a11ign/lab.git");
  origin = await warmOrigins({ github: clone }, realOriginRun, () => clock);
  assert.equal(origin(clone), "git@github.com:a11ign/.github.git", "the answer is kept, so the sweeps do not spawn git every time");
  clock += 400_000;
  assert.equal(origin(clone), "git@github.com:a11ign/.github.git", "an old answer is still the last one read until the clones are warmed again");
  origin = await warmOrigins({ github: clone }, realOriginRun, () => clock);
  assert.equal(origin(clone), "git@github.com:a11ign/lab.git", "and read again once it is old");
  const gone = join(clone, "no-such-clone");
  origin = await warmOrigins({ gone }, realOriginRun, () => clock);
  assert.equal(origin(gone), undefined, "a path that is no clone has no origin");
});

async function warmCutOff(clone: string, now: Clock, path: string | undefined) {
  try {
    return await warmOrigins({ lab: clone }, realOriginRun, now);
  } finally {
    process.env.PATH = path;
  }
}

test("HEY-303: a git that is cut off reading a clone's origin leaves the origin read before, so the repository is still served", async () => {
  const clone = temporaryDirectory("origin-cut-off-");
  execFileSync("git", ["-C", clone, "init", "-q"], { env: sandboxGitEnvironment() });
  execFileSync("git", ["-C", clone, "remote", "add", "origin", "git@github.com:a11ign/lab.git"], { env: sandboxGitEnvironment() });
  let clock = 1_000;
  await warmOrigins({ lab: clone }, realOriginRun, () => clock);
  const shim = temporaryDirectory("git-cut-off-");
  writeFileSync(join(shim, "git"), "#!/bin/sh\nkill -9 $$\n", { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${shim}:${path}`;
  clock += 400_000;
  const origin = await warmCutOff(clone, () => clock, path);
  assert.equal(origin(clone), "git@github.com:a11ign/lab.git");
});

test("HEY-100: loading the gate takes the reviewer's login from the App the host declares", () => {
  const host = JSON.parse(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8")) as Record<string, unknown>;
  const path = join(temporaryDirectory("reviewer-app-host-"), "host.json");
  writeFileSync(path, JSON.stringify({ ...host, github: { identity: { reviewer: { mode: "github-apps", ...APP } } } }));
  const script = `const port = await import(${JSON.stringify(new URL("./reviewer-port.ts", import.meta.url).href)}); await port.loadReviewerGate(); process.stdout.write(port.reviewerLogin());`;
  const printed = execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ATOMAUT_HOST: path }, encoding: "utf8" });
  assert.equal(printed, APP.slug);
});

/** A GitHub App the host declares under `slug`, as its identity block holds one. */
const declaredApp = (slug: string) => ({ mode: "github-apps", appId: "1", keyPath: `/scratch/${slug}.pem`, slug });

test("HEY-245: loading the gate takes the workers' login from the App the host declares, with a scheduler, workers and reviewer that are three Apps", () => {
  const host = JSON.parse(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8")) as Record<string, unknown>;
  const path = join(temporaryDirectory("workers-app-host-"), "host.json");
  writeFileSync(path, JSON.stringify({ ...host, github: { identity: { scheduler: declaredApp("x-scheduler"), workers: declaredApp("x-workers"), reviewer: declaredApp("x-reviewer") } } }));
  const script = `const port = await import(${JSON.stringify(new URL("./reviewer-port.ts", import.meta.url).href)}); await port.loadReviewerGate(); process.stdout.write(JSON.stringify(port.replyAuthorsOf("x-scheduler[bot]")));`;
  const printed = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ATOMAUT_HOST: path }, encoding: "utf8" })) as string[];
  assert.equal(printed.includes("x-workers[bot]"), true, printed.join(","));
  assert.equal(printed.includes("x-reviewer[bot]"), false);
});
