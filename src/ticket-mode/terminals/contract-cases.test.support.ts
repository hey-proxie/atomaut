/** What every implementation of `Terminals` does (HEY-697): each case is run over herdr's and over the double. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { Case, Contract, Refused, Subject } from "./contract-cases.test.support.types.ts";
import type { StartOrder, Terminals } from "./index.types.ts";
import { isUnanswered } from "./unanswered.ts";

const CASES: readonly Case[] = [
  ["a start opens a terminal, and sees to its pane before the agent is up", startOpens],
  ["a refused start names the run and leaves no terminal", startRefused],
  ["a start that gets no answer counts when the agent is up", lostStartWithAgent],
  ["a start that gets no answer and no agent rejects as unanswered, and leaves no terminal", lostStartWithoutAgent],
  ["an empty listing is a list, and one that could not be asked is null", emptyAndUnasked],
  ["sessions, occupants and panes name the run that was started", namesTheRun],
  ["when nothing can be asked, sessions are empty, occupants are null and panes reject", nothingAnswers],
  ["each kind of read gives its own part", readsEachPart],
  ["a read of a pane there is none of rejects with pane_not_found", readsNoPane],
  ["a prompt and keys reach the pane", typingReaches],
  ["a prompt on a dialog is refused with agent_blocked", dialogRefuses],
  ["the two pids of a pane are named", namesPids],
  ["a close ends the terminal, and a second is refused with workspace_not_found", closesOnce],
];

/**
 * Register the contract's cases for one implementation.
 * @param contract its name, in each test's title, and what makes a fresh one
 * @param contract.implementation the name
 * @param contract.subject makes a fresh one
 */
export function contractCases({ implementation, subject }: Contract): void {
  for (const [what, holds] of CASES) test(`HEY-697: ${implementation}: ${what}`, async () => holds(await subject()));
}

const order = (over: Partial<StartOrder> = {}): StartOrder =>
  ({ name: "t-nbf-1", folder: "/work/nbf-1", env: { KEY: "NBF-1" }, agentArguments: ["--model", "sonnet"], what: "NBF-1", beforeAgent: async () => {}, ...over });

const said = (word: string) => (error: unknown) => String((error as Refused).stderr).includes(word);

const labels = async (terminals: Terminals) => present(await terminals.list(), "the listing").map(({ label, status }) => [label, status]);

async function startOpens({ terminals }: Subject): Promise<void> {
  const seen: unknown[] = [];
  const opened = await terminals.start(order({ beforeAgent: async (pane) => { seen.push(pane, await labels(terminals)); } }));
  assert.equal(terminals.paneOf(opened.workspace), opened.pane);
  assert.deepEqual(seen, [opened.pane, [["t-nbf-1", "unknown"]]]);
  assert.deepEqual(present(await terminals.list(), "the listing"), [{ label: "t-nbf-1", status: "idle", workspace: opened.workspace }]);
}

async function startRefused({ terminals, refuseStart }: Subject): Promise<void> {
  refuseStart();
  await assert.rejects(terminals.start(order()), /could not start Claude for NBF-1/);
  assert.deepEqual(await labels(terminals), []);
}

async function lostStartWithAgent({ terminals, loseStart }: Subject): Promise<void> {
  loseStart(true);
  const opened = await terminals.start(order());
  assert.deepEqual(await labels(terminals), [["t-nbf-1", "idle"]]);
  assert.equal(opened.pane, terminals.paneOf(opened.workspace));
}

async function lostStartWithoutAgent({ terminals, loseStart }: Subject): Promise<void> {
  loseStart(false);
  await assert.rejects(terminals.start(order()), isUnanswered);
  assert.deepEqual(await labels(terminals), []);
}

async function emptyAndUnasked({ terminals, cutOff }: Subject): Promise<void> {
  await terminals.ready();
  assert.deepEqual([await terminals.list(), await terminals.list({ watch: true })], [[], []]);
  cutOff();
  assert.deepEqual([await terminals.list(), await terminals.list({ watch: true })], [null, null]);
}

async function namesTheRun({ terminals }: Subject): Promise<void> {
  const { workspace, pane } = await terminals.start(order());
  assert.deepEqual([...(await terminals.sessions())], [[workspace, "session-t-nbf-1"]]);
  assert.deepEqual(await terminals.occupants(), [{ workspace, label: "t-nbf-1", name: null, session: "session-t-nbf-1", status: "idle" }]);
  assert.deepEqual(await terminals.panes(), [pane]);
}

async function nothingAnswers({ terminals, cutOff }: Subject): Promise<void> {
  await terminals.start(order());
  cutOff();
  assert.deepEqual([...(await terminals.sessions())], []);
  assert.equal(await terminals.occupants(), null);
  await assert.rejects(terminals.panes(), isUnanswered);
}

async function readsEachPart({ terminals, show, keepsHistory }: Subject): Promise<void> {
  const { pane } = await terminals.start(order());
  await show(pane, "one\ntwo", "zero\none\ntwo");
  assert.equal(await terminals.read(pane, { part: "screen" }), "one\ntwo");
  assert.equal(await terminals.read(pane, { part: "screenTail", lines: 1 }), "two");
  assert.equal(await terminals.read(pane, { part: "history", lines: 3 }), keepsHistory ? "zero\none\ntwo" : "one\ntwo");
}

async function readsNoPane({ terminals }: Subject): Promise<void> {
  await assert.rejects(terminals.read("w9:p1", { part: "screen" }), said("pane_not_found"));
}

async function typingReaches({ terminals, typed }: Subject): Promise<void> {
  const { pane } = await terminals.start(order());
  await terminals.prompt(pane, "go on");
  await terminals.press(pane, ["down", "enter"]);
  assert.deepEqual(await typed(pane), { prompts: ["go on"], keys: ["down", "enter"] });
}

async function dialogRefuses({ terminals, typed, showDialog }: Subject): Promise<void> {
  const { pane } = await terminals.start(order());
  await showDialog(pane);
  await assert.rejects(terminals.prompt(pane, "again"), said("agent_blocked"));
  const { prompts } = await typed(pane);
  assert.deepEqual(prompts, []);
}

async function namesPids({ terminals, read, pidsOf }: Subject): Promise<void> {
  const { pane } = await terminals.start(order());
  assert.equal(await terminals.shellPid(pane, read), pidsOf(pane).shell);
  assert.equal(await terminals.claudePid(pane, read), pidsOf(pane).claude);
}

async function closesOnce({ terminals }: Subject): Promise<void> {
  const { workspace } = await terminals.start(order());
  await terminals.close(workspace);
  assert.deepEqual(await labels(terminals), []);
  await assert.rejects(terminals.close(workspace), said("workspace_not_found"));
}
