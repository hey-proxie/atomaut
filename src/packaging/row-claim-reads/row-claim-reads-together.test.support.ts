/** The fixtures the tests of `row-claim-reads-together.test.ts` share with the tests moved out of it. */

import { createCodeHost } from "../../../plugins/github/code-host/code-host.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { fakePluginDependencies } from "../../plugins/fakes/dependencies.ts";
import type { GhAnswer,GhCall } from "../../row-claim.types.ts";
import { claimRow } from "../../row-claim/claim-writes/label-claim.ts";
import { connectionOf,readsRowsByLabel } from "../row-state/rows-by-label-fixtures.ts";
import type { FailedChild,RowFakeOptions } from "./row-claim-reads-together.types.ts";

export const REST = "\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n";

export const NO_REGION = `## Region\n\nNo file declared here.\n${REST}`;

export const fieldsOf = (arguments_: string[]) => arguments_[arguments_.indexOf("--json") + 1] ?? "";

export const isWrite = (arguments_: string[]) => arguments_[0] === "label" || (arguments_[0] === "issue" && arguments_[1] === "edit")
  || (arguments_[0] === "api" && arguments_[1] === "--method");

/**
 * Whether a call reads the row's labels and state over REST. The labels are read before the batch, since `decideClaim` waits on them.
 * @param arguments_ the `gh` arguments of the call
 */
export const isLabelRead = (arguments_: string[]) => arguments_[0] === "api" && /^repos\/[^/]+\/[^/]+\/issues\/3566$/.test(arguments_[1] ?? "");

/**
 * What a test hands the claim as its `run`: nothing it may reach `gh` through, since the claim's `gh` is the code host's. The code host is the GitHub plugin's own over an `exec` that notes each call and
 * answers by argv, ONE AT A TIME: this file is about WHEN the claim's reads wait, in the command language the plugin builds, so it runs the plugin's operations and not the fake's.
 * @param seen the calls the claim makes, in order, appended as they happen
 * @param options what the fake `gh` answers, as `ghAnswer` takes it
 */
export function sequentialRun(seen: GhCall[], options: RowFakeOptions = {}) {
  substituteCodeHost(createCodeHost(fakePluginDependencies({ exec: (_file, arguments_) => {
    seen.push({ args: [...arguments_], repo: undefined });
    return execOutcome([...arguments_], options);
  } })));
  return noGh as never;
}

/**
 * The outcome of one `gh` call the fake answers: its stdout, or the failed child's status, stdout and stderr.
 * @param arguments_ the `gh` arguments the claim passed
 * @param options what the fake `gh` answers, as `ghAnswer` takes it
 */
export function execOutcome(arguments_: string[], options: RowFakeOptions) {
  try {
    return { status: 0, stdout: ghAnswer(arguments_, options), stderr: "" };
  } catch (error) {
    const failed = error as FailedChild;
    return { status: failed.status ?? 1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
}

/**
 * What `gh` answers, by argv: a row with nothing in its way, whose body is `options.body`.
 * @param arguments_ the `gh` arguments the claim passed
 * @param options the row's body and labels, and the words that make a call fail
 */
export function ghAnswer(arguments_: string[], options: RowFakeOptions = {}): string {
  if ((options.refuse ?? []).some((word) => arguments_.includes(word))) {
    throw Object.assign(new Error("Command failed: gh"), { status: 1, stderr: "HTTP 502", stdout: "" });
  }
  if (isLabelRead(arguments_)) return JSON.stringify({ number: 3566, title: "A row", labels: options.labels ?? [], state: "open" });
  if (arguments_[0] === "issue" && arguments_[1] === "view") return issueViewAnswer(arguments_, options);
  if (readsRowsByLabel(arguments_) !== null) return connectionOf([]);
  if (isWrite(arguments_)) return "";
  return "[]";
}

/**
 * What `gh issue view` answers: the edge, the body and labels, or the row's state.
 * @param arguments_ the `gh` arguments the claim passed
 * @param options the row's body and labels
 */
export function issueViewAnswer(arguments_: string[], options: RowFakeOptions): string {
  if (fieldsOf(arguments_) === "blockedBy") return JSON.stringify({ blockedBy: { nodes: [] } });
  if (fieldsOf(arguments_).split(",").includes("body")) return JSON.stringify({ body: options.body ?? NO_REGION, labels: (options.labels ?? []) });
  return JSON.stringify({ number: 3566, title: "A row", labels: options.labels ?? [], state: "OPEN" });
}

/**
 * A `run` that is never to reach `gh`: the claim's `git` and board snapshot only.
 * @param command the command the claim tried to run through it
 */
export const noGh = (command: string): string => { throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`); };

/**
 * A batch that answers as `ghAnswer` does and notes every call it was handed, one entry per BATCH.
 * The batch asks every call even after one is refused, so a refused pull-request list can add the later repositories' lists, which the one-at-a-time claim stops short of.
 * @param batches the list each batch's calls are noted in
 * @param options what the fake answers, as `ghAnswer` takes it
 */
export function fakeBatch(batches: GhCall[][], options: RowFakeOptions = {}) {
  return (calls: GhCall[]): GhAnswer[] => {
    batches.push(calls);
    return calls.map((call) => {
      try { return { stdout: ghAnswer(call.args, options) }; } catch { return { failed: true as const, stdout: "", stderr: "HTTP 502", status: 1 }; }
    });
  };
}

export const claim = (dependencies: Record<string, unknown>) => claimRow(3566, "worker-3566", { moveStatus: () => ({ moved: true }), ...dependencies } as never);

export const keyOf = (call: GhCall) => JSON.stringify(call.args);

export const beforeFirstWrite = (calls: GhCall[]) => calls.slice(0, calls.findIndex((call) => isWrite(call.args)));
