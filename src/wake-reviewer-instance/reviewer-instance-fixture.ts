/**
 * The seams the reviewer-instance tests share: the order a gate emits for a pull request, a herdr and a git that record each
 * call in one event log, and the stub `git` a test that runs the tick as a process puts on PATH.
 */
import { join } from "node:path";

import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { startedPanes } from "../packaging/started-programs/started-pane.ts";
import { INSIDE } from "../review/review-trust.ts";
import { REMOVAL_LOG_ENV } from "../worktree/worktree-removal.ts";
import type { CheckoutLinkRequest, CheckoutState, Events, FakeCheckoutOptions } from "./reviewer-instance-fixture.types.ts";

process.env[REMOVAL_LOG_ENV] = join(temporaryDirectoryForFile("review-removal-log-"), "worktree-removals");

export const agents = (spec: Record<string, string>) =>
  Object.entries(spec).map(([label, status]) => ({ label, status }));

/**
 * The order the gate emits for PR `prNumber`: addressed to `reviewer-<prNumber>`, the name `parityOwner` returns.
 * @param prNumber the pull request the order is for
 * @param cause the gate's reason for the order
 */
export const reviewOrder = (prNumber: number, cause = "draft-awaiting-verdict") => ({
  session: `reviewer-${prNumber}`, cause, causeKey: `reviewer-${prNumber}/${cause}/pr-${prNumber}/abc12345`,
  prompt: `Draft #${prNumber} is green with no verdict at its head.`, trust: INSIDE,
});

export const REVIEW_ROOT = "/reviews-root";
export const PRIMARY = "/primary";
/** A head for pull request `pr` -- a 40-hex string, `gen` being which push it is. */
export const headOf = (pr: number, gen = 1) => `${String(gen).padStart(8, "d")}${String(pr).padStart(32, "0")}`;

/**
 * A `git` and a filesystem that behave as the checkout path needs and record what was asked, in the same event log
 * as herdr. NOTHING here touches a disk: a checkout is a set of paths and the head each one is at.
 * @param given the event log, shared with herdr, and the failures to inject, all off by default
 * @param given.events the event log, shared with herdr
 * @param given.failFetch make the fetch of the pull request's head fail
 * @param given.failRemove make removing a checkout fail
 * @param given.failLink make the dependency step fail
 */
export function fakeCheckout(given: FakeCheckoutOptions = {}) {
  const { events = [], failFetch = false, failRemove = false, failLink = false } = given;
  const state: CheckoutState = { events, trees: new Map(), gen: new Map(), refs: new Set(), failFetch, failRemove, failLink };
  const git = async (_command: string, arguments_: string[]) => {
    state.events.push(`git ${arguments_.join(" ")}`);
    return answerGit(state, arguments_);
  };
  const link = ({ path }: CheckoutLinkRequest) => answerLink(state, path);
  return { git, trees: state.trees, refs: state.refs, exists: (path: string) => state.trees.has(path),
    push: (pr: number) => state.gen.set(pr, (state.gen.get(pr) ?? 1) + 1),
    seams: { git, link, exists: (path: string) => state.trees.has(path), root: REVIEW_ROOT, repoRoot: PRIMARY } };
}

function answerGit(state: CheckoutState, arguments_: string[]) {
  const line = arguments_.join(" ");
  const pr = Number(/pr-(\d+)/.exec(line)?.[1] ?? 0);
  if (line.includes(" fetch ")) return fetchPullHead(state, line);
  if (line.includes("rev-parse --verify")) return `${headOf(pr, state.gen.get(pr) ?? 1)}\n`;
  if (line.includes("worktree add")) return addTree(state, arguments_);
  if (line.includes(" checkout ")) return checkoutTree(state, arguments_);
  if (line.endsWith("rev-parse HEAD")) return `${state.trees.get(arguments_[1])}\n`;
  if (line.includes("worktree remove")) return removeTree(state, arguments_);
  if (line.includes("update-ref -d")) return dropRef(state, pr);
  throw new Error(`unexpected git ${line}`);
}

function fetchPullHead(state: CheckoutState, line: string) {
  if (state.failFetch) throw new Error("fatal: couldn't find remote ref refs/pull/x/head\nmore");
  state.refs.add(Number(/pull\/(\d+)\/head/.exec(line)?.[1]));
  return "";
}

function addTree(state: CheckoutState, arguments_: string[]) {
  state.trees.set(arguments_.at(-2) ?? "", arguments_.at(-1) ?? "");
  return "";
}

function checkoutTree(state: CheckoutState, arguments_: string[]) {
  state.trees.set(arguments_[1], arguments_.at(-1) ?? "");
  return "";
}

function removeTree(state: CheckoutState, arguments_: string[]) {
  if (state.failRemove) throw new Error("fatal: cannot remove: locked\nmore");
  state.trees.delete(arguments_.at(-1) ?? "");
  return "";
}

function dropRef(state: CheckoutState, pr: number) {
  state.refs.delete(pr);
  return "";
}

function answerLink(state: CheckoutState, path: string) {
  state.events.push(`link ${path}`);
  return state.failLink ? `${PRIMARY}/node_modules does not exist: the tick's own checkout has no dependencies to link` : null;
}

/**
 * A `herdr` that records every call and answers `workspace create` with the shape the live org answers.
 * @param events the event log each call is appended to
 */
export function recordingHerdr(events: Events = []) {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    events.push(`herdr ${arguments_.join(" ")}`);
    return herdrAnswer(arguments_, pane(arguments_));
  };
  const said = (verb: string) => calls.map((c) => c.join(" ")).filter((s) => s.includes(verb));
  return { calls, run, said, events };
}

function herdrAnswer(arguments_: string[], answered: string | null) {
  if (answered !== null) return answered;
  if (arguments_.join(" ").includes("workspace create")) {
    return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
  }
  return "{}";
}
