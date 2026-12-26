/**
 * The pull request list that `readMergedPulls` reads, and the script's entry with its `gh` answered (the real start is in the end-to-end file): the tests that read outside the module's own fixtures.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMergedPulls, main } from "../readings/wakes-per-row.ts";
import { hostFileWithoutStateDirectory } from "../lib/stand-ins/undeclared-host-fixture.ts";
import { WINDOW } from "./wakes-per-row-fixture.ts";
import { answeringPrograms } from "../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { asProgram, crashingAsNode, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";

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
 * A `gh` that is refused by the rate limit, and answers no other program.
 * @param request the program that is run
 */
const refused: StandIn = (request) => (request.file === "gh" ? { status: 1, stderr: "HTTP 403 rate limit exceeded\n" } : undefined);

test("run as a command a failed read exits 1 with the error on stderr, never 0 and never silent", async () => {
  const home = temporaryDirectory("wakes-per-row-");
  mkdirSync(join(home, ".claude", "projects"), { recursive: true });
  mkdirSync(join(home, ".cache", "atomaut"), { recursive: true });
  for (const file of ["wake-ledger", "spare-cycles"]) writeFileSync(join(home, ".cache", "atomaut", file), "");
  writeFileSync(join(home, ".cache", "atomaut", "spare-instances.json"), "{}");
  const argv = ["--from", "2026-10-04T00:00:00Z", "--to", "2026-10-04T13:00:00Z", "--repos", "a11ign/a11ign"];
  const script = new URL("../commands/readings/wakes-per-row-cli.ts", import.meta.url);
  const run = await answeringPrograms(refused, () => inProcess(asProgram(script, argv, () => crashingAsNode(main)()), { HOME: home, ATOMAUT_HOST: hostFileWithoutStateDirectory() }));
  assert.equal(run.status, 1, `stderr: ${run.stderr}`);
  assert.match(run.stderr, /rate limit exceeded|gh/i, "the cause is printed");
  assert.equal(run.stdout, "", "no reading is printed from a failed read");
});
