// @ts-check
/**
 * The unsettled requests of a run to the ticket writer.
 */
import { join } from "node:path";

import { requestTitle, WRITER_REQUEST_FILE, writerRequestId } from "../agent-filing/writer-requests.ts";
import type { Asked } from "../agent-filing/writer-requests.types.ts";
import type { Run, RunFiles } from "../gather.types.ts";
import { WRITER_REQUEST_PREFIX } from "../ledger.ts";
import type { PassState } from "../pass-state.ts";
import type { PendingRequest } from "../pending.types.ts";
import { lastHeldAs } from "./gather-reads.ts";
import { holdAgain, holdUnread } from "./held-again.ts";
import { isOpen, onceEach, sinceOf } from "./runs.ts";

/**
 * The requests of `run` to the ticket writer that are unsettled, with a line said for each thing in its file that was not read. A machine with no `tickets.writer` has none, and says so.
 * @param state the pass
 * @param file the run's file as read
 * @param file.run a run on the queue, or one that left it with something held
 * @param file.requested what its requests file holds
 */
export async function pendingRequests(state: PassState, file: Pick<RunFiles, "run" | "requested">): Promise<PendingRequest[]> {
  const { run } = file;
  const { requests, skipped, unread } = file.requested;
  for (const line of skipped) state.say(`board filing: ${line}`);
  if (unread === true) holdUnread(state, run, WRITER_REQUEST_PREFIX);
  const open = onceEach(requests, (request) => request).map((request) => ({ id: writerRequestId(run.key, request), key: run.key, request })).filter(({ id }) => isOpen(state, run, id));
  if (state.ctx.settings.writer !== null) return Promise.all(open.map((asked) => requestOf(state, run, asked)));
  if (open.length > 0) holdUnwritten(state, open);
  return [];
}

/**
 * Say that `open` cannot be queued, and hold again those of `open` that the last pass held, on a machine that names no `tickets.writer` now: a request that a person may have released is not forgotten.
 * @param state the pass
 * @param open the unsettled requests of a run, at least one
 */
function holdUnwritten(state: PassState, open: readonly Asked[]): void {
  state.say(`board filing: ${open[0].key} asked for tickets to be written, and this machine names no tickets.writer: nothing is queued`);
  for (const { id } of open) {
    const last = lastHeldAs(state, id);
    if (last !== undefined) holdAgain(state, { ...last, why: "writer" }, "no board action: this machine names no tickets.writer, which queues it");
  }
}

/**
 * The request `asked` of `run`, as a pending filing. It ranks as a follow-up.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 * @param asked the request
 */
async function requestOf(state: PassState, run: Run, asked: Asked): Promise<PendingRequest> {
  const since = await sinceOf(state, asked.id, join(run.dir, WRITER_REQUEST_FILE));
  return { kind: "request", id: asked.id, title: requestTitle(asked.request), runKey: run.key, severity: "follow-up", since, released: state.marked.released.has(asked.id), asked };
}
