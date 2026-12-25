/**
 * The pull request list that `readMergedPulls` reads, and the script run as a command with its `gh` stubbed: the tests that read outside the module's own fixtures.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readMergedPulls } from "../readings/wakes-per-row.ts";
import { hostFileWithoutStateDirectory } from "../lib/undeclared-host-fixture.ts";
import { WINDOW } from "./wakes-per-row-fixture.ts";

const listed = (number: any, mergedAt: any, updatedAt = mergedAt) => ({ number, created_at: "2026-10-01T00:00:00Z", merged_at: mergedAt, updated_at: updatedAt, body: null });

/**
 * A fake `gh api` over a pull-requests list, 100 to a page; it records every path it is asked for.
 * @param pulls the pull requests of the list, newest update first
 */
function pullsList(pulls: any) {
  const paths: any[] = [];
  const gh = (commandArguments: any) => {
    paths.push(commandArguments[commandArguments.indexOf("GET") + 1]);
    const page = Number(commandArguments.find((commandArgument: any) => commandArgument.startsWith("page="))?.slice("page=".length) ?? 1);
    return pulls.slice((page - 1) * 100, page * 100);
  };
  return { gh, paths };
}

test("readMergedPulls reads repos/<repo>/pulls, keeps the pull requests merged inside the window, and never asks the search API", async () => {
  const list = pullsList([
    listed(5, "2026-10-04T14:00:00Z"),
    listed(4, "2026-10-04T12:00:00Z"),
    listed(3, null, "2026-10-04T11:00:00Z"),
    listed(2, "2026-10-04T01:00:00Z"),
    listed(1, "2026-10-03T23:00:00Z", "2026-10-03T23:00:00Z"),
  ]);
  const pulls = await readMergedPulls("a11ign/a11ign", WINDOW, list.gh);
  assert.deepEqual(pulls.map((pull) => pull.number), [2, 4], "oldest merge first, whatever order the list came in");
  assert.deepEqual(pulls[0], { repo: "a11ign/a11ign", number: 2, createdAt: "2026-10-01T00:00:00Z", mergedAt: "2026-10-04T01:00:00Z", body: "" });
  assert.deepEqual(list.paths, ["repos/a11ign/a11ign/pulls"], "one page; no search/issues");
});

test("readMergedPulls refuses a window the list cannot finish in its page limit, in this tool's own flag, instead of returning part of it", async () => {
  const endless = pullsList(Array.from({ length: 3000 }, (_, index) => listed(index + 1, "2026-10-04T05:00:00Z", "2026-10-04T05:00:00Z")));
  await assert.rejects(readMergedPulls("a11ign/a11ign", WINDOW, endless.gh), /more than 3000 closed pull requests.*start --from later/);
  assert.equal(endless.paths.length, 30, "thirty pages were read, then it stopped");
});

const broken = () => { throw new Error("gh api repos/a11ign/a11ign/pulls: HTTP 403 rate limit exceeded"); };

test("readMergedPulls lets any other failure through as it came, with no flag advice added to it", async () => {
  await assert.rejects(readMergedPulls("a11ign/a11ign", WINDOW, broken), (error: any) => error.message === "gh api repos/a11ign/a11ign/pulls: HTTP 403 rate limit exceeded");
});

/**
 * The script run as a command, with `gh` replaced by a stub that runs `ghBody` and a `HOME` holding the empty sources it reads.
 * @param ghBody the shell body of the stub `gh`
 */
function runCommand(ghBody: any) {
  const home = mkdtempSync(join(tmpdir(), "wakes-per-row-"));
  try {
    writeFakeHome(home, ghBody);
    return spawnWakesPerRow(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

function writeFakeHome(home: string, ghBody: any) {
  mkdirSync(join(home, "bin"));
  mkdirSync(join(home, ".claude", "projects"), { recursive: true });
  mkdirSync(join(home, ".cache", "atomaut"), { recursive: true });
  for (const file of ["wake-ledger", "spare-cycles"]) writeFileSync(join(home, ".cache", "atomaut", file), "");
  writeFileSync(join(home, ".cache", "atomaut", "spare-instances.json"), "{}");
  writeFileSync(join(home, "bin", "gh"), `#!/bin/sh\n${ghBody}\n`);
  chmodSync(join(home, "bin", "gh"), 0o755);
}

function spawnWakesPerRow(home: string) {
  const script = fileURLToPath(new URL("../readings/wakes-per-row.ts", import.meta.url));
  return spawnSync(process.execPath, [script, "--from", "2026-10-04T00:00:00Z", "--to", "2026-10-04T13:00:00Z", "--repos", "a11ign/a11ign"], {
    encoding: "utf8", timeout: 60_000, env: { ...process.env, HOME: home, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${join(home, "bin")}:${process.env.PATH}` },
  });
}

test("run as a command it prints the reading and exits 0: the entry module's top-level await must not wait on the `trace` import that imports it back", () => {
  const run = runCommand("echo '[]'");
  assert.equal(run.status, 0, `exit ${run.status}, stderr: ${run.stderr}`);
  assert.match(run.stdout, /merged rows/i, "the reading was printed");
});

test("run as a command a failed read exits 1 with the error on stderr, never 0 and never silent", () => {
  const run = runCommand("echo 'HTTP 403 rate limit exceeded' >&2; exit 1");
  assert.equal(run.status, 1, `stderr: ${run.stderr}`);
  assert.match(run.stderr, /rate limit exceeded|gh/i, "the cause is printed");
  assert.equal(run.stdout, "", "no reading is printed from a failed read");
});
