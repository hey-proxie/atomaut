/**
 * What the tests of HEY-545 share: merge queue run 52299569802 as the GitHub plugin reads it from the recorded answers, #3070's arming events, and the board's log.
 */
import { readFileSync } from "node:fs";

import { readQueueFailureAsync } from "../../../plugins/github/merge-flow/merge-queue/queue-failure.ts";
import { present } from "../../lib/present.ts";
import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueFailure } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { HoldEvent } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { Act, TakenLog } from "./fixture.types.ts";

const RECORDED = JSON.parse(readFileSync(new URL("../../../plugins/github/merge-flow/recorded-52299569802.json", import.meta.url), "utf8"));

export const RUN_URL: string = RECORDED.run.html_url;
export const CAUSE = "Failed to download archive 'https://codeload.github.com/actions/setup-node/tar.gz/8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce' after 3 attempts.";
export const WORDS = `GitHub could not start suite (3): ${CAUSE} (${RUN_URL})`;

/** The run of #3070 as `readQueueFailure` answers it over the recorded `gh` answers. */
export async function recordedFailure(): Promise<QueueFailure> {
  const read = await readQueueFailureAsync("https://github.com/hey-proxie/atomaut/pull/3070", RECORDED.run.head_sha, recordedGh);
  return present(read, "the queue failure read for pull request 3070");
}

/** A `gh` that answers the recorded run, its jobs and their annotations, by the `path` it is asked for. */
async function recordedGh([, path]: string[]): Promise<string> {
  if (path.includes("event=merge_group")) return JSON.stringify({ workflow_runs: [RECORDED.run] });
  const annotated = /check-runs\/(\d+)\//.exec(path)?.[1];
  return JSON.stringify(annotated === undefined ? RECORDED.jobs : RECORDED.annotations[annotated]);
}

/** A run in which a step of the workflow itself failed. */
export const REAL: QueueFailure = { runId: 7, runUrl: "https://github.com/o/r/actions/runs/7", jobs: [{ name: "ui", step: "Test", detailsUrl: "https://github.com/o/r/actions/runs/7/job/8" }] };

/** The arming events of #3070's timeline: auto-merge turned on, then into the queue, then out of it. */
export const ARMED_EVENTS: readonly HoldEvent[] = [
  { __typename: "AutoMergeEnabledEvent", createdAt: "2026-12-28T12:44:25Z", actor: { login: "DanBeckDev" } },
  { __typename: "AddedToMergeQueueEvent", createdAt: "2026-12-28T12:56:16Z", actor: { login: "DanBeckDev" } },
  { __typename: "RemovedFromMergeQueueEvent", createdAt: "2026-12-28T13:03:03Z", reason: "failed_checks", actor: { login: "github-merge-queue" } },
];

/** A removal by the queue for failed checks, the `n`th of a head. */
export const ejection = (n: number): QueueRemoval => ({ at: Date.parse("2026-12-28T13:03:03Z") + n * 600_000, reason: "failed_checks", actor: "github-merge-queue", groupCommit: `group${n}` });

/** Run `act` and give what the board wrote to its log meanwhile. */
export async function logOf(act: Act): Promise<string> {
  const log = takenLog();
  try {
    await act();
    return log.text();
  } finally {
    log.release();
  }
}

/** Take what is written to the board's log from here until `release` is called. */
function takenLog(): TakenLog {
  const lines: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return { text: () => lines.join(""), release: () => { process.stderr.write = write; } };
}
