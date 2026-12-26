// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { createCodeHost } from "../../plugins/github/code-host/code-host.ts";
import { claimRow } from "../row-claim-program.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { fakePluginDependencies } from "../plugins/fakes/dependencies.ts";
import { readElsewherePrs } from "../work-gate/reads.ts";
import { workGateSource } from "../lib/source-reading/work-gate-source.ts";

afterEach(() => forgetActivation());

test("#3566: an open list the tick already read is not read again by `readElsewherePrs`, a refusal is kept as a refusal, and a repository not yet read still is", () => {
  const scopes = [
    { key: "", code: { repo: "a11ign/a11ign" }, tracker: { repo: "a11ign/a11ign" } },
    { key: "agent-org", code: { repo: "a11ign/agent-org" }, tracker: null },
    { key: "control", code: { repo: "a11ign/control" }, tracker: null },
  ];
  const asked: string[] = [];
  const run = (commandArguments: string[], repository?: string) => {
    asked.push(`${repository} ${commandArguments.includes("merged") ? "merged" : "open"}`);
    return JSON.stringify(commandArguments.includes("merged") ? [] : [{ number: 38 }]);
  };
  readElsewherePrs({ scopes: scopes as never, run: run as never });
  assert.deepEqual(asked, ["a11ign/agent-org open", "a11ign/agent-org merged", "a11ign/control open", "a11ign/control merged"], "the control: with nothing known, both lists are asked of both");

  asked.length = 0;
  const readAlready = [{ number: 41, repoKey: "agent-org", repo: "a11ign/agent-org" }];
  const known = [{ scope: scopes[1], read: { prs: readAlready } }, { scope: scopes[2], read: { prs: null } }];
  const read = readElsewherePrs({ scopes: scopes as never, run: run as never, known: known as never })!;
  assert.deepEqual(asked, ["a11ign/agent-org merged", "a11ign/control merged"], "only the merged lists, which the lanes do not read, are asked");
  assert.equal(read.open, null, "a refused list stays refused: the claim is skipped, never read as `no open pull request`");
  const oneKnown = readElsewherePrs({ scopes: [scopes[0], scopes[1]] as never, run: run as never, known: known as never })!;
  assert.deepEqual(oneKnown.open, readAlready, "the known list is what is returned, not a re-read one");

  asked.length = 0;
  readElsewherePrs({ scopes: scopes as never, run: run as never, known: [known[0]] as never });
  assert.deepEqual(asked, ["a11ign/agent-org merged", "a11ign/control open", "a11ign/control merged"], "a repository not among the known lanes is still read in full");
});

test("#3566: `main` hands the lanes `readOtherScopes` read to the claim-stall read, so no other repository's open list is asked twice", () => {
  const source = workGateSource();
  assert.match(source, /claimStallsWithFacts\(lanes\.openRowsRead, lanes\.claimedComments, \{ prs: lanes\.prs, otherScopes: lanes\.otherScopes, seams: \{ openRowsPaced: !lanes\.primaryRead \}, waitFacts: lanes\.waitReads\?\.facts \?\? undefined \}\)/);
  assert.match(source, /elsewhere: \(\) => readElsewherePrs\(\{ known: otherScopes \}\)/);
});

/**
 * The row's labels and state are read over REST, `gh api repos/<repo>/issues/<n>`, not `gh issue view`, and REST's state is lower case.
 * @param commandArguments the argv of one gh call
 */
const isLabelRead = (commandArguments: string[]) => commandArguments[0] === "api" && /^repos\/[^/]+\/[^/]+\/issues\/\d+$/.test(commandArguments[1] ?? "");

const labelReadAnswer = (reads: number): string => {
  const labels = reads === 1 ? ["ready"] : ["in-progress", "session:worker-9", "started", "was-ready"];
  return JSON.stringify({ number: 77, title: "A row", state: "open", labels: labels.map((name) => ({ name })) });
};

/**
 * The run a claim must never reach: every read it makes goes through the code host instead.
 * @param command the command the claim tried to run
 */
const rejectedRun = (command: string): string => { throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`); };

/**
 * A `gh` for one `ready` row whose body states its template fields and whose `blockedBy` is empty; every call it is asked is kept, in order. The claim's `gh` is the code host's, so the code host is the GitHub
 * plugin's own over an `exec` that answers by argv: this test counts the commands the plugin builds and the memo keeps, which the fake's rows (that ignore `run`) cannot say.
 * The body is asked as `body,labels` in one argv, for the template check's read and B4's Region lookup, so the answer matches on the field and not on the string.
 * @param given the options of the reads
 * @param given.failBody whether the body read fails, as a refused read does
 */
function claimReads({ failBody = false } = {}) {
  const calls: string[][] = [];
  let labelReads = 0;
  const answer = (commandArguments: string[]): string => {
    calls.push(commandArguments);
    const json = commandArguments[commandArguments.indexOf("--json") + 1];
    if (isLabelRead(commandArguments)) {
      labelReads += 1;
      return labelReadAnswer(labelReads);
    }
    if (commandArguments[1] === "view" && json.split(",").includes("body")) {
      if (failBody) throw new Error("simulated: the body read failed");
      return JSON.stringify({ body: "Region: none\nAcceptance: x\nOpen-check: y\n" });
    }
    if (json === "blockedBy" && commandArguments[1] === "view") return JSON.stringify({ blockedBy: { nodes: [] } });
    return "[]";
  };
  substituteCodeHost(createCodeHost(fakePluginDependencies({ exec: (_file, commandArguments) => {
    try {
      return { status: 0, stdout: answer([...commandArguments]), stderr: "" };
    } catch (error) {
      return { status: 1, stdout: "", stderr: Error.isError(error) ? error.message : String(error) };
    }
  } })));
  return { calls, run: rejectedRun as never };
}
/**
 * The `issue view` calls whose `--json` fields are exactly `json` or include it as one field (`body` is asked as `body,labels`).
 * @param calls the argv of each gh call the claim made
 * @param json the field the calls are asked for
 */
const rowReads = (calls: string[][], json: string) => calls.filter((commandArguments) => {
  const fields = commandArguments[commandArguments.indexOf("--json") + 1] ?? "";
  return commandArguments[0] === "issue" && commandArguments[1] === "view" && (fields === json || fields.split(",").includes(json));
}).length;

test("#3566: one claim reads the row's body and its blockedBy edge ONCE each, and still reads its labels fresh before and after the write", () => {
  const { calls, run } = claimReads();
  const got = claimRow(77, "worker-9", { run, moveStatus: () => ({ moved: true }) });
  assert.equal(got.claimed, true, JSON.stringify(got));
  assert.equal(rowReads(calls, "body"), 1, "the template check and B4's Region lookup both ask for the body");
  assert.equal(rowReads(calls, "blockedBy"), 1, "the claim's own check and B2/B4's both ask for the edge");
  assert.equal(calls.filter(isLabelRead).length, 3, "the labels are NOT remembered: before the checks, before the write, after it");
});

test("#3566 CONTROL: a read that FAILED is retried, not remembered, so a failed body read still reaches the second check", () => {
  const { calls, run } = claimReads({ failBody: true });
  claimRow(77, "worker-9", { run, moveStatus: () => ({ moved: true }) });
  assert.equal(rowReads(calls, "body"), 2, "the template check's read failed (the claim fails open) and B4's Region lookup asked again");
});
