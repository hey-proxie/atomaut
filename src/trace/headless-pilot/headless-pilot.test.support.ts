/**
 * What the headless pilot's unit and end-to-end tests arrange alike: the rows in the fake code host, the `gh` stub behind the script's guard and the transcript a run of `claude` leaves.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { REPO } from "../../project/project-identity.ts";
import type { Labels, SnapshotAsk } from "./headless-pilot.types.ts";

export const CAPS = { maxTurns: 40, maxBudgetUsd: 2.5 };
export const NAMED_ON = 4200;
export const EVEN_ROW = 4300;
export const SESSION_ID = "11111111-2222-3333-4444-555555555555";
export const CLAUDE_VERSION = "9.9.9 (Fake Code)";
const SONNET = "claude-sonnet-5-5";

export const rowBody = (fleet = "No -- a unit test.", acceptance = "test -f accept.ok") => [
  "## Region", "", "```", "a11ign:src/x.mjs", "```", "", "## Acceptance", "", "```bash", acceptance, "```", "", "## Fleet", "", fleet, ""].join("\n");

/**
 * A row's issue record. A row with no session label, but other labels, is not claimed.
 * @param number the row's number
 * @param options the row's state, labels, body and title
 * @param options.state OPEN or CLOSED
 * @param options.labels the names of the row's labels
 * @param options.body the row's markdown body
 * @param options.title the row's title
 */
export const issue = (number: number, { state = "OPEN", labels = [] as Labels, body = rowBody(), title = `row ${number}` } = {}) =>
  ({ number, state, title, body, labels: labels.map((name) => ({ name })) });

export type Issues = Record<number, ReturnType<typeof issue>>;

export const validIssues = (): Issues => ({ [NAMED_ON]: issue(NAMED_ON, { body: `Pilot rows.\nPilot-rows: ${EVEN_ROW}, 4302\n` }), [EVEN_ROW]: issue(EVEN_ROW) });
export const options = (over = {}) => ({ row: EVEN_ROW, namedOn: NAMED_ON, caps: CAPS, dryRun: false, ...over });
export const refusedWith = (got: any) => ("refused" in got ? got.refused.refusal : null);

/**
 * The transcript of the fake `claude`: two priced turns of 1000 input and 500 output tokens at Sonnet 5.5's $2 and $10 per million, and a third on a model with no price, so the trace cost is a floor and says so.
 */
export const TRANSCRIPT = [["msg_1", SONNET], ["msg_2", SONNET], ["msg_3", "model-with-no-price"]].map(([id, model]) => JSON.stringify({
  type: "assistant", timestamp: `2026-10-08T12:00:0${id!.slice(-1)}Z`, requestId: `req_${id}`,
  message: { id, model, role: "assistant", content: [{ type: "text", text: "x" }], usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } } },
})).join("\n") + "\n";

/**
 * The lines the fake `claude` prints: chatter, the `init` record and the `result` record.
 * @param subtype the result's subtype
 */
export const streamOf = (subtype: string) => ["some chatter that is not json",
  JSON.stringify({ type: "system", subtype: "init", session_id: SESSION_ID }),
  JSON.stringify({ type: "result", subtype, is_error: subtype !== "success", num_turns: 6, total_cost_usd: 0.123, session_id: SESSION_ID })].join("\n") + "\n";

/**
 * Where `claude` leaves a run's transcript under its config directory, written there.
 * @param configDirectory the Claude config directory
 */
export function writeTranscript(configDirectory: string): void {
  const directory = join(configDirectory, "projects", "-fake-cwd");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${SESSION_ID}.jsonl`), TRANSCRIPT);
}

/**
 * The rows seeded in a fake code host that is now the active one, the `gh` stub behind the script's own read-only guard, and every `rowSnapshotOf` request made of the host.
 * The stub is a backstop: a write that gets past the guard still fails the run.
 * @param issues the rows to seed, keyed by number
 */
export function seededHost(issues: Issues) {
  const ghCalls: string[][] = [];
  const host = hostHolding(issues);
  const snapshotAsks: SnapshotAsk[] = [];
  const snapshotOf = host.rows!.rowSnapshotOf;
  host.rows!.rowSnapshotOf = (request) => { snapshotAsks.push(request); return snapshotOf(request); };
  substituteCodeHost(host);
  return { ghStub: stubRecording(ghCalls), ghCalls, snapshotAsks };
}

function stubRecording(ghCalls: string[][]) {
  return (arguments_: string[]) => {
    ghCalls.push(arguments_);
    const isWriteCall = !(arguments_[0] === "issue" && arguments_[1] === "view") && (arguments_[0] !== "api" || arguments_.includes("-X"));
    if (isWriteCall) throw new Error(`STUB gh: a write reached the org: gh ${arguments_.join(" ")}`);
    return "";
  };
}

function hostHolding(issues: Issues) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  for (const [number, seeded] of Object.entries(issues)) {
    host.rowsWorld.rows.set(Number(number), fakeRow(host.rowsWorld, Number(number), { state: seeded.state as "OPEN" | "CLOSED", title: seeded.title, body: seeded.body, labels: seeded.labels.map((label) => label.name) }));
  }
  return host;
}

/**
 * The folders and the output of one run of the pilot under `root`.
 * @param root the test's own temporary folder
 * @param checkout the repository the worktree is made from
 */
export const folders = (root: string, checkout: string) =>
  ({ scratch: join(root, "scratch"), checkout, recordDir: join(root, "records"), configDir: join(root, "claude-config"), out: (_line: string) => {} });
