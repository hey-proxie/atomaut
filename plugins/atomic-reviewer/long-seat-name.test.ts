import assert from "node:assert/strict";
import { test } from "node:test";

import { HERDR_AGENT_NAME, herdrAgentName } from "../../src/herdr-agents/agent-start.ts";
import { present } from "../../src/lib/present.ts";
import type { CodeHost } from "../../src/plugins/contracts/code-host.types.ts";
import { createFakeCodeHost } from "../../src/plugins/fakes/code-host.ts";
import { reviewingHelpers } from "../../src/plugins/handed-to-plugins/reviewing-helpers.ts";
import { REPO } from "../../src/project/project-identity.ts";
import { loadReviewerGate } from "../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import type { HerdrRun, StatusEntry } from "./long-seat-name.types.ts";
import { atomicReviewerPort } from "./port.ts";
import { answeredReviewDiff } from "./review-diff.test.support.ts";

const OWNER = REPO.split("/", 1)[0];
/**
 * herdr 0.9.3 refuses an agent name over 32 characters, and this label is 33, so the agent is named by herdrAgentName while the workspace keeps the full label.
 */
const LABEL = "reviewer-announcement-emulator-11";
const PR_URL = `https://github.com/${OWNER}/announcement-emulator/pull/11`;

/** A herdr that opens workspaces, starts agents and lists the workspaces `listed` holds by label. `refuse` makes `agent start` fail the way herdr does: its answer on stdout, a bare line on stderr. */
function herdr(listed: Map<string, string>, refuse?: string) {
  const calls: string[][] = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    if (arguments_.includes("create")) return JSON.stringify({ result: { root_pane: { pane_id: "w1:p1" }, workspace: { workspace_id: "w1" } } });
    if (refuse !== undefined && arguments_.includes("start")) throw Object.assign(new Error("Command failed: herdr agent start"), { stdout: JSON.stringify({ error: { message: refuse } }), stderr: "" });
    if (arguments_.includes("workspace") && arguments_.includes("list")) return JSON.stringify({ result: { workspaces: [...listed].map(([label, status]) => ({ label, workspace_id: "w1", agent_status: status })) } });
    return JSON.stringify({ type: "ok" });
  };
  return { run, calls };
}

function portOver(run: HerdrRun) {
  const codeHost = hostWithPull();
  const helpers = reviewingHelpers({ session: "tickets", run, runAsync: async (arguments_) => run(arguments_), codeHost: () => codeHost, clones: { "announcement-emulator": "/repos/announcement-emulator" }, instance: "work", heads: new Map() });
  return atomicReviewerPort(helpers, { mint: async () => null, checkout: async () => ({ path: "/work/pr-11", head: "h1" }), reviewDiff: answeredReviewDiff().reviewDiff });
}

/** A code host that holds the pull request ready, green and inside the org, at head `h1`, and keeps the head's review claims, so the reviewer's claim is on the head after it is written. */
function hostWithPull(): CodeHost {
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(`${OWNER}/announcement-emulator`, 11, { head: "h1", state: "open", trust: "inside", settled: true, reviews: [] });
  const entries: StatusEntry[] = [];
  return {
    ...host,
    readReviewClaims: async () => ({ entries }),
    writeReviewClaim: async ({ description }) => { entries.push({ id: entries.length + 1, description, created: Date.now() }); return null; },
  };
}

test("A11-241: the reviewer for announcement-emulator#11 keeps the full workspace label, starts and prompts one agent name within herdr's limit, and is live under the full label", async () => {
  await loadReviewerGate();
  const listed = new Map<string, string>();
  const herd = herdr(listed);
  const port = portOver(herd.run);
  assert.equal(LABEL.length, 33, "the seat's label is the one herdr refuses as an agent name");
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }), { label: LABEL });
  const create = present(herd.calls.find((arguments_) => arguments_.includes("create")), "the herdr call that creates the workspace");
  assert.equal(create[create.indexOf("--label") + 1], LABEL, "the workspace is labelled with the full name");
  const start = present(herd.calls.find((arguments_) => arguments_.includes("start")), "the herdr call that starts the agent");
  const prompt = present(herd.calls.find((arguments_) => arguments_.includes("prompt")), "the herdr call that prompts the agent");
  const name = start[start.indexOf("start") + 1];
  assert.match(name, HERDR_AGENT_NAME);
  assert.equal(name, herdrAgentName(LABEL));
  assert.equal(prompt[prompt.indexOf("prompt") + 1], name, "the prompt goes to the agent that was started");
  assert.equal(await port.live({ pr: PR_URL, head: "h1" }), false, "not live until herdr lists its workspace");
  listed.set(LABEL, "working");
  assert.equal(await port.live({ pr: PR_URL, head: "h1" }), true, "live from a listing under the full label");
});

test("A11-241: herdr's refusal of the start, answered on stdout, reaches the start's refusal with herdr's message", async () => {
  await loadReviewerGate();
  const reason = "invalid_agent_name: agent name must start with a lowercase letter";
  const herd = herdr(new Map(), reason);
  const port = portOver(herd.run);
  const started = await port.start({ pr: PR_URL, head: "h1" });
  assert.ok("refusal" in started && started.refusal.includes(reason), JSON.stringify(started));
});

test("A11-241: a blocked reviewer with a long label has its pane read and its trust dialog answered through the short name", async () => {
  await loadReviewerGate();
  const root = "/repos/announcement-emulator";
  const pane = `\n  Trust this folder? Codex can read, edit, and run files here. Trusting will apply to the repository root: ${root}\n\n› 1. Trust and continue\n  2. Don't trust\n\n  Press enter to continue\n`;
  const calls: string[][] = [];
  const run = (arguments_: string[]): string => {
    calls.push(arguments_);
    if (arguments_.includes("read")) return pane;
    if (arguments_.includes("workspace") && arguments_.includes("list")) return JSON.stringify({ result: { workspaces: [{ label: LABEL, workspace_id: "w1", agent_status: "blocked" }] } });
    return JSON.stringify({ type: "ok" });
  };
  const codeHost = hostWithPull();
  const helpers = reviewingHelpers({ session: "tickets", run, runAsync: async (arguments_) => run(arguments_), codeHost: () => codeHost, clones: { "announcement-emulator": root }, instance: "work", heads: new Map([[LABEL, "h1"]]) });
  const port = atomicReviewerPort(helpers, { codexTrust: { rootOf: async () => root, ensure: (trusted) => ({ kind: "present", root: trusted, file: "config.toml", level: "trusted" }), log: () => {} } });
  const answer = await port.unblock({ pr: PR_URL, head: "h1" });
  assert.ok(answer !== null && "answered" in answer, JSON.stringify(answer));
  const name = herdrAgentName(LABEL);
  assert.deepEqual(calls.find((arguments_) => arguments_.includes("read")), ["--session", "tickets", "agent", "read", name, "--source", "visible"]);
  assert.deepEqual(calls.find((arguments_) => arguments_.includes("send-keys")), ["--session", "tickets", "agent", "send-keys", name, "enter"]);
});
