/** HEY-642: what `publish` refuses before it reads a proposal or starts a program, the draft's words, and that nothing of the board reaches any of it. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { Results } from "../../../ticket-eval/results.types.ts";
import { improveAnswer } from "../command.ts";
import { askFor, NOW, repeatedFailure, standIn } from "../propose.test.support.ts";
import { propose } from "../propose.ts";
import type { Candidates } from "../propose.types.ts";
import { folderOf, ON as DRAFTS_ON, standInWorld, withChanged } from "./publish.test.support.ts";
import type { Change, TrialChange } from "./publish.test.support.types.ts";
import { publish } from "./publish.ts";
import type { PublishDependencies, Qualified } from "./publish.types.ts";
import { draftBody } from "./publish-text.ts";

const unreachable = (): never => {
  throw new Error("reached the code host, or ran an Acceptance");
};
const ON = { enabled: true, draftPulls: true, perWeek: 1, maxUsd: 1 } as const;

const over = (changes: Partial<PublishDependencies> = {}): PublishDependencies => {
  const { board } = repeatedFailure(0);
  return { board, now: () => NOW, toolRoot: "/tool", environment: {}, codeHost: { repositoryOf: unreachable, pullsOf: unreachable, gh: unreachable }, accept: unreachable, settings: () => ON, ...changes };
};

test("a run the board started cannot publish, and an installation with nothing configured publishes nothing", async () => {
  for (const name of ["ATOMAUT_TICKET", "ATOMAUT_TICKET_HOST", "ATOMAUT_RUN_UNIT"]) {
    await assert.rejects(publish({ id: "x", repo: null }, over({ environment: { [name]: "set" } })), new RegExp(String.raw`the board started \(${name} is set\), and publishing is a person's act`));
  }
  await assert.rejects(publish({ id: "x", repo: null }, over({ settings: undefined })), /drafts are off/);
  await assert.rejects(publish({ id: "x", repo: null }, over({ settings: () => ({ ...ON, draftPulls: false }) })), /drafts are off/);
  await assert.rejects(publish({ id: "x", repo: null }, over({ settings: () => ({ ...ON, enabled: false }) })), /drafts are off/);
});

test("a name that is no attempt is refused, a path too, and so is an attempt that ran no trial", async () => {
  const dependencies = over();
  for (const id of ["nothing", "../nothing"]) await assert.rejects(publish({ id, repo: null }, dependencies), /no attempt /);
  const made = { clone: "/clone", base: "b", candidate: "c", path: "p", passage: "Check.", diff: "d\n" };
  const candidates: Candidates = { make: () => made, open: unreachable, insert: unreachable, writesAnotherBrief: () => Promise.resolve(true) };
  const answer = await propose(askFor(), { board: dependencies.board, now: () => NOW, toolRoot: "/tool", evaluator: standIn().evaluator, candidates });
  await assert.rejects(publish({ id: answer.split("/").at(-1) as string, repo: null }, dependencies), /no trial ran \(too few cases/);
});

test("the draft names a lesson only as one, and carries no hypothesis", () => {
  const measured = { quality: { baseline: 0.5, candidate: null } };
  const found = {
    proposal: { problem: { fingerprint: "lesson:secret-org/secret-repo:3", label: "the lesson's words", tickets: 3 }, evidence: ["T-1"], costUsd: null, hypothesis: "from the lesson" },
    comparison: { pairs: [], evidence: { wins: 0, losses: 0, p: 1 }, totals: measured },
  } as unknown as Qualified;
  const body = draftBody(found);
  assert.match(body, /a daily lesson, in 3 tickets/);
  assert.match(body, /Pass rate 50% unchanged, unknown with the passage/);
  assert.match(body, /Cost: unknown\./);
  assert.doesNotMatch(body, /secret|the lesson's words|from the lesson/);
});

test("only the improve command imports the improvements, so the board does nothing of them", () => {
  const sources = fileURLToPath(new URL("../../../", import.meta.url));
  const importers = readdirSync(sources, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".ts") && !path.startsWith("ticket-mode/improvements/"))
    .filter((path) => /(?:from |import\()"[^"]*\/improvements\//.test(readFileSync(join(sources, path), "utf8")))
    .map((path) => relative(sources, join(sources, path)));
  assert.deepEqual(importers, ["commands/readings/improve-cli.ts"]);
});

/** `results.json` with each trial made over by `change`, and what `over` says of the whole. */
const results = (change: TrialChange, over: Partial<Results> = {}): Change => (text) => {
  const kept = JSON.parse(text) as Results;
  return JSON.stringify({ ...kept, ...over, trials: kept.trials.map((trial) => ({ ...trial, ...change(trial) })) });
};

test("a regression, a tie, too small a sample, a broken limit, simulated results and a changed plan are each refused by name, though the ledger says qualified", async () => {
  const world = await standInWorld();
  const { id, dependencies, host, done } = world;
  const refused = (name: string, change: Change, why: RegExp) =>
    withChanged(world, { name, change }, () => assert.rejects(publish({ id, repo: null }, dependencies), why));
  await refused("results.json", results((trial) => ({ outcome: trial.arm === "baseline" ? "passed" : "failed" })), /rejected: worse/);
  await refused("results.json", results(() => ({ outcome: "passed" })), /inconclusive: no useful difference/);
  await refused("results.json", results((trial) => (trial.case === "H-1" ? {} : { outcome: "not-started" })), /inconclusive: insufficient evidence/);
  await refused("results.json", results((trial) => ({ costUsd: trial.arm === "candidate" ? 2 : 1 })), /rejected: a broken limit: the median cost/);
  await refused("results.json", results(() => ({}), { mode: "simulated" }), /not published: simulated: better/);
  await refused("plan.json", (text) => JSON.stringify({ ...JSON.parse(text), minimumCases: 2 }), /plan\.json is not the plan/);
  assert.deepEqual([done, host.calls], [[], []]);
});

test("another patch, a code host that is not named and a failed Acceptance are refused, with nothing committed or pushed", async () => {
  const { id, dependencies, tree, host, done } = await standInWorld();
  const refused = (changes: Partial<PublishDependencies>, why: RegExp) => assert.rejects(publish({ id, repo: null }, { ...dependencies, ...changes }), why);
  const made = tree.remake({ source: "", patch: "", work: "" });
  await refused({ tree: { ...tree, remake: () => ({ ...made, passage: "Another one." }) } }, /is not the candidate the results were made from/);
  await refused({ tree: { ...tree, remake: () => ({ ...made, candidate: "d" }) } }, /is not the candidate/);
  await refused({ codeHost: { ...host.codeHost, repositoryOf: () => undefined } }, /is no repository of the code host/);
  await refused({ accept: () => 1 }, /did not pass its check/);
  assert.deepEqual([done, host.calls], [["commit"], []]);
});

test("a passage that holds what may not be published is refused by name, with nothing committed or pushed", async () => {
  const address = ["10", "20", "30", "40"].join(".");
  const { id, dependencies, host, done } = await standInWorld(`Ask ${address} first.`);
  await assert.rejects(publish({ id, repo: null }, dependencies), /not published: REFUSING[\s\S]*private LAN IPv4/);
  assert.deepEqual([done, host.calls], [[], []]);
});

test("a checkout named by a relative path is read from its whole path, which the Acceptance's link to its dependencies needs", async () => {
  const { id, dependencies, tree } = await standInWorld();
  const sources: string[] = [];
  const remake: typeof tree.remake = (ask) => {
    sources.push(ask.source);
    return tree.remake(ask);
  };
  await publish({ id, repo: "a-checkout" }, { ...dependencies, tree: { ...tree, remake } });
  assert.deepEqual(sources, [join(process.cwd(), "a-checkout")]);
});

test("a proposal whose plan is gone is refused by the file's name", async () => {
  const { board, id, dependencies } = await standInWorld();
  rmSync(join(folderOf(board, id), "plan.json"));
  await assert.rejects(publish({ id, repo: null }, dependencies), /plan\.json is not there \(folders are removed after 180 days\)/);
});

test("the command hands the checkout it is given to the publication", async () => {
  const { board, id, dependencies, tree } = await standInWorld();
  const sources: string[] = [];
  const remake: typeof tree.remake = (ask) => {
    sources.push(ask.source);
    return tree.remake(ask);
  };
  await improveAnswer(["publish", id, "--repo=/a-checkout"], () => board, { now: NOW, publishing: () => Promise.resolve({ ...dependencies, tree: { ...tree, remake } }) });
  assert.deepEqual(sources, ["/a-checkout"]);
});

test("an open draft of the problem and a branch that ever had a pull request are refused, so one patch gives one draft", async () => {
  const { id, dependencies, tree, host, done } = await standInWorld();
  assert.match(await publish({ id, repo: null }, dependencies), /^a draft pull request is opened on o\/atomaut from improve\//);
  await assert.rejects(publish({ id, repo: null }, dependencies), /an open draft for the same problem is there, pull request #1/);
  const head = host.pulls.keys().toArray()[0];
  const other = `${head.slice(0, -12)}000000000000`;
  host.pulls.set(other, [{ number: 9, state: "OPEN" }]);
  host.pulls.set(head, [{ number: 1, state: "CLOSED" }]);
  await assert.rejects(publish({ id, repo: null }, { ...dependencies, tree: { ...tree, branchesOf: () => [other] } }), /an open draft for the same problem.*#9/);
  await assert.rejects(publish({ id, repo: null }, dependencies), /this patch was already opened, as pull request #1/);
  assert.deepEqual([done, host.calls.length], [["commit", "push"], 1]);
});

test("the draft is created as one and nothing else is asked of the code host: no ready, approval, arm or merge", async () => {
  const { id, dependencies, host } = await standInWorld();
  await publish({ id, repo: null }, dependencies);
  assert.deepEqual(host.calls.map((words) => words.slice(0, 2)), [["pr", "create"]]);
  assert.ok(host.calls[0].includes("--draft"));
});

test("a switch turned off before the push stops it, and a draft that was not opened is opened by the same command again", async () => {
  const { id, dependencies, host, done } = await standInWorld();
  let reads = 0;
  const turnedOff = () => {
    reads += 1;
    return { ...DRAFTS_ON, draftPulls: reads < 2 };
  };
  await assert.rejects(publish({ id, repo: null }, { ...dependencies, settings: turnedOff }), /drafts are off/);
  assert.deepEqual(done, ["commit"]);
  const down = { ...host.codeHost, gh: () => { throw new Error("the code host is down"); } };
  await assert.rejects(publish({ id, repo: null }, { ...dependencies, codeHost: down }), /is pushed, so the same command again opens it\n[\s\S]*the code host is down/);
  assert.match(await publish({ id, repo: null }, dependencies), /^a draft pull request is opened/);
});
