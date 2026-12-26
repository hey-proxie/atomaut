// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every child runs `ticket:serve` against a fake herdr on PATH and a key file; nothing reaches GitHub, Linear or the real herdr
/**
 * Nothing is reviewed, approved or queued by a person for the ticket a writer run files. This one runs the board in this process; what `ticket:serve` does as a process is in the
 * `serve-ticket-only-*.e2e.test.ts` files beside it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { HOST_FILE_ENV, readTicketSettings } from "../settings/settings.ts";
import { createBoard } from "../server.ts";
import { herdrName } from "../pool/pool.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import type { ReadyCheck, TicketKey } from "./serve-ticket-only-host.types.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import { WRITER_HOST } from "./serve-ticket-only-host.test.support.ts";

/**
 * Resolves once `isReady` holds, polling the pool's background work; fails the test when it does not hold in time. The pool starts a run in the background, and a tick that finds the pool busy returns at once, so the start has to be waited for.
 * @param isReady the condition to wait for
 */
async function waitFor(isReady: ReadyCheck): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (isReady()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  assert.fail("the background work did not finish");
}

/**
 * A herdr that lists each label's workspace with its status, as the pool's tests read it, and opens a workspace for each start.
 * @param status the agent status each label reports
 */
function herdrWith(status: Map<string, string>) {
  let next = 0;
  return (arguments_: string[]): string => {
    if (arguments_.includes("create")) {
      next += 1;
      return JSON.stringify({ result: { root_pane: { pane_id: `w${next}:p1` }, workspace: { workspace_id: `w${next}` } } });
    }
    if (arguments_.includes("agent") && arguments_.includes("list")) {
      return JSON.stringify({ result: { agents: [...status].map(([label]) => ({ name: null, workspace_id: `w${label.replaceAll(/\D/g, "")}`, agent_session: { value: `session-${label}` } })) } });
    }
    if (arguments_.includes("list")) return JSON.stringify({ result: { workspaces: [...status].map(([label, s]) => ({ label, agent_status: s })) } });
    return JSON.stringify({ type: "ok" });
  };
}

test("on a ticket-only host, a new-ticket request runs the writer, which files its ticket, and the board shows the ticket it filed when the run ends", async () => {
  const root = temporaryDirectory("serve-ticket-writer-");
  const keyPath = join(root, "linear.key");
  writeFileSync(keyPath, "lin_api_test\n");
  const hostPath = join(root, "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: { demo: join(root, "demo") }, stateDir: join(root, "state"),
    tickets: { linearKey: { path: keyPath }, ...WRITER_HOST } }));
  const settings = readTicketSettings({ [HOST_FILE_ENV]: hostPath });
  assert.equal(settings.writer?.model, "opus", "the writer's defaults, on a host that names no more");
  const source: TicketSource = createFakeTracker([fakeTicket("NBF-101", { title: "feat: show requests", url: "https://linear.app/x/NBF-101", branch: "nbf-101", status: "Backlog", team: "NBF" })]);
  const status = new Map<string, string>();
  const board = createBoard({ settings, source, codeHost: createFakeCodeHost(), key: "k".repeat(48), queuePath: join(root, "state", "tickets", "queue.json"), choicePath: join(root, "state", "tickets", "choice.json"),
    poolDeps: { ...programStandIns(), herdr: herdrWith(status), wait: async () => {}, now: () => 100, load: () => ({ load: 1, cores: 14 }), transcriptsRoot: join(root, "transcripts"),
      pluginRecord: join(root, "no-plugin-record.json"), hostFile: hostPath } });
  const [, asked] = await board.api("POST", "/api/writer", { body: { request: "Show the requests a person made" } }) as [number, any];
  const id = asked.runs[0].id as string;
  assert.equal(asked.runs[0].status, "queued");
  await waitFor(() => board.store.get().writers?.[0].phase === "running");
  const label = herdrName(`writer-${id}`);
  assert.equal(board.store.get().writers?.[0].phase, "running", "the writer started on the ticket-only host");
  const directory = join(root, "state", "tickets", "writer", id);
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /for this request: Show the requests a person made, in /);
  writeFileSync(join(directory, "created-issues.jsonl"), `${JSON.stringify({ identifier: "NBF-101" })}\n`);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "created", created: ["NBF-101"] }));
  status.set(label, "idle");
  await board.pool.tick();
  await waitFor(() => board.store.get().writers?.[0].phase === "finished");
  assert.equal(board.store.get().entries.length, 0, "and queued nothing: the person queues it from Pick, if they want it queued");
  const [, ready] = await board.api("GET", "/api/writer", { body: {} }) as [number, any];
  assert.deepEqual([ready.runs[0].status, ready.runs[0].tickets.map(({ key }: TicketKey) => key)], ["done", ["NBF-101"]]);
});
