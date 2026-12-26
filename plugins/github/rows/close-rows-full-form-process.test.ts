// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the closer runs in this process and every program it starts is answered here; nothing reaches GitHub
/**
 * #2995, DONE-WHEN 3, AS A REAL PROCESS: THE ROW CLOSER SETTLES A ROW OF THE TRACKER THAT A PULL REQUEST OF ANOTHER REPOSITORY NAMED IN THE FULL FORM (`Closes owner/repo#N`).
 *
 * Moved from `src/packaging/closed-row/close-rows-full-form.test.ts` (A11-160, step 9). The closer's decisions are core's; what a process shows is that the real program reaches `gh` THROUGH THE GITHUB PLUGIN: it reads the pull
 * request's closing references with the one GraphQL lookup the plugin builds, closes the row in the TRACKER (not the pull request's repository), strips its claim labels there, and aims nothing at the other
 * repository's own row. It is the plugin's end-to-end test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { answeringPrograms } from "../../../src/lib/stand-ins/stand-in-programs.test.support.ts";
import type { Said, StandIn } from "../../../src/lib/stand-ins/stand-in-programs.test.support.types.ts";
import { main } from "../../../src/close-rows-for-merged-pr.ts";
import { asProgram, inProcess } from "../../../src/lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import type { CloserRowState } from "./close-rows-full-form-process.types.ts";

const PROJECT = process.env.A11IGN_CHECKOUT ?? "/home/agent/repos/a11y-witness";
/**
 * The host file that names the project. The project is found through it, never by counting directories up from `src`, and the default is set only when the file is there, since a CI runner has no primary checkout.
 */
const PROJECT_HOST = join(PROJECT, ".agent-org/host.json");
if (!process.env.ATOMAUT_HOST && existsSync(PROJECT_HOST)) {
  process.env.ATOMAUT_HOST = PROJECT_HOST;
}

const CLOSER = new URL("../../../src/commands/close-rows-for-merged-pr-cli.ts", import.meta.url);
const TRACKER = "a11ign/a11ign";
const LAYER = "a11ign/agent-org";

/**
 * Orders two strings by their code units, as the default `sort` does, which the lint rule asks to be spelled with a compare function.
 * @param a the first string
 * @param b the second string
 */
const byCodeUnit = (a: string, b: string): number => Number(a > b) - Number(a < b);

/**
 * The closer over PR 17 with a `gh` that answers its one pull-request read and records every other call.
 * @param options the settings of the fake row
 * @param options.rowState the state of the tracker's row, `OPEN` or `CLOSED`
 */
async function runCloser({ rowState }: CloserRowState) {
  const pr = { merged: true, baseRefName: "main", mergedAt: "2026-10-02T14:00:00Z", headRefName: "agent/x-2995", body: "Closes a11ign/a11ign#2995",
    mergeCommit: { oid: "abc1234" }, closingIssuesReferences: { nodes: [
      { number: 2995, state: rowState, repository: { nameWithOwner: TRACKER }, labels: { nodes: [{ name: "in-progress" }, { name: "session:worker-2995" }] }, timelineItems: { nodes: [] } },
      { number: 4, state: "OPEN", repository: { nameWithOwner: LAYER }, labels: { nodes: [{ name: "in-progress" }] }, timelineItems: { nodes: [] } }] } };
  const log: string[][] = [];
  const gh: StandIn = ({ file, args }) => {
    if (file !== "gh") return undefined;
    log.push(args);
    return closerAnswer(args, pr);
  };
  const run = await answeringPrograms(gh, () => inProcess(asProgram(CLOSER, ["17"], () => main()), { GITHUB_REPOSITORY: LAYER }, temporaryDirectory("close-rows-full-form-")));
  return { run, issueCalls: log.filter((commandArguments) => commandArguments[0] === "issue") };
}

function closerAnswer(commandArguments: string[], pr: object): Said {
  const query = commandArguments.find((a) => a.startsWith("query=")) ?? "";
  if (query.includes("pullRequest(number:")) return { stdout: JSON.stringify(pr) };
  if (query.includes("rateLimit")) return { stdout: "HTTP/2 200\nx-ratelimit-used: 1\n\n{}" };
  if (commandArguments[0] === "issue") return {};
  return { status: 1, stderr: "NOT_FOUND (a11ign.projectV2): Could not resolve to a ProjectV2 with the number 1" };
}

test("done-when 3, POSITIVE CONTROL: a row still open is closed by the closer, in the TRACKER, naming the other repository's pull request", async () => {
  const { run, issueCalls } = await runCloser({ rowState: "OPEN" });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.deepEqual(issueCalls.map((commandArguments) => commandArguments[1]).toSorted(byCodeUnit), ["close", "edit"], "one close and one strip, neither asked twice");
  const close = issueCalls.find((commandArguments) => commandArguments[1] === "close");
  assert.deepEqual([close?.[2], close?.[close.indexOf("--repo") + 1]], ["2995", TRACKER]);
  assert.match(close?.[close.indexOf("--comment") + 1] ?? "", /PR a11ign\/agent-org#17 merged as `abc1234` and declared `Closes a11ign\/a11ign#2995`/);
  const strip = issueCalls.find((commandArguments) => commandArguments[1] === "edit");
  assert.deepEqual([strip?.[2], strip?.[strip.indexOf("--repo") + 1]], ["2995", TRACKER]);
  assert.ok(issueCalls.every((commandArguments) => commandArguments[commandArguments.indexOf("--repo") + 1] === TRACKER && commandArguments[2] !== "4"), "nothing was aimed at the layer's own #4, which this merge never named");
});

test("done-when 3: a row GitHub already closed natively is not closed again -- only its labels and Status are settled", async () => {
  const { run, issueCalls } = await runCloser({ rowState: "CLOSED" });
  assert.match(run.stdout, /#2995 ALREADY CLOSED -- left alone/);
  assert.equal(issueCalls.some((commandArguments) => commandArguments[1] === "close"), false);
  const strip = issueCalls.find((commandArguments) => commandArguments[1] === "edit");
  assert.deepEqual([strip?.[2], strip?.[strip.indexOf("--repo") + 1]], ["2995", TRACKER]);
  assert.deepEqual(strip?.filter((a: any, i: any) => strip[i - 1] === "--remove-label").toSorted(byCodeUnit), ["in-progress", "session:worker-2995"]);
  assert.match(run.stdout + run.stderr, /DEGRADED|Status/, "and the Status move was ASKED for (the shim's board is unreadable, which the closer reports rather than hides)");
});

test("#2822: a row the body declares and GitHub did not resolve is read once, and closed once", async () => {
  const unresolved = { merged: true, baseRefName: "main", mergedAt: "2026-10-02T14:00:00Z", headRefName: "agent/x-2995", body: "Closes #2995",
    mergeCommit: { oid: "abc1234" }, closingIssuesReferences: { nodes: [] } };
  const declared = { number: 2995, state: "OPEN", labels: { nodes: [] }, timelineItems: { nodes: [] } };
  const log: string[] = [];
  const gh: StandIn = ({ file, args }) => {
    if (file !== "gh") return undefined;
    const said = args.join(" ");
    log.push(said);
    return said.includes("issue(number:2995){number state labels") ? { stdout: JSON.stringify(declared) } : closerAnswer(args, unresolved);
  };
  const run = await answeringPrograms(gh, () => inProcess(asProgram(CLOSER, ["17"], () => main()), { GITHUB_REPOSITORY: TRACKER }, temporaryDirectory("close-rows-declared-")));
  assert.equal(log.filter((said) => said.includes("issue(number:2995){number state labels")).length, 1, run.stderr + run.stdout);
  assert.equal(log.filter((said) => said.startsWith("issue close 2995")).length, 1, run.stderr + run.stdout);
});
