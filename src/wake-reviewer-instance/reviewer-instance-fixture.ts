/**
 * The seams the reviewer-instance tests share: the order a gate emits for a pull request, a herdr and a git that record each
 * call in one event log, and the stub `git` a test that runs the tick as a process puts on PATH.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { INSIDE } from "../review/review-trust.ts";
import { REMOVAL_LOG_ENV } from "../worktree/worktree-removal.ts";
import { startedPanes } from "../packaging/started-pane.ts";
import { temporaryDirectoryForFile } from "../lib/tmp-fixture.ts";

process.env[REMOVAL_LOG_ENV] = join(temporaryDirectoryForFile("review-removal-log-"), "worktree-removals");

/**
 * The door's spelling as the INSTALLER writes it (`${A11Y_REVIEWER_BIN:-$HOME/reviewer/bin}/pr-review-verdict`), read from the script and not
 * restated and not imported from `wake.ts`: a pin that reads the order's own constant agrees with whatever the order prints (#3316).
 */
export const DOOR_SPELLING = (() => {
  const line = readFileSync(fileURLToPath(new URL("../../plugins/github/reviewer/install-reviewer-bin.sh", import.meta.url)), "utf8").split("\n").find((scriptLine) => scriptLine.startsWith("dest="));
  const spelled = /\$\{A11Y_REVIEWER_BIN:-([^}]+)\}\/(pr-review-verdict)\}?"?$/.exec(line ?? "");
  assert.ok(spelled, `could not read the installer's default out of: ${line}`);
  return `${spelled[1]}/${spelled[2]}`;
})();
export const escapedForRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const agents = (spec: Record<string, string>) =>
  Object.entries(spec).map(([label, status]) => ({ label, status }));
/** `engineerRoles()` since #2505: the three standing engineers are retired and the spares are a FAMILY, so no address is listed. */
export const ROSTER: string[] = [];
/** The mode of the stub commands: the tick invokes `herdr` and `gh` as commands, so the stubs have to be runnable. */
export const STUB_MODE = 0o755;
export const TICK_ENTRY = fileURLToPath(new URL("../work-tick.ts", import.meta.url));

/**
 * The order the gate emits for PR `prNumber`: addressed to `reviewer-<prNumber>`, the name `parityOwner` returns.
 * @param prNumber the pull request the order is for
 * @param cause the gate's reason for the order
 */
export const reviewOrder = (prNumber: number, cause = "draft-awaiting-verdict") => ({
  session: `reviewer-${prNumber}`, cause, causeKey: `reviewer-${prNumber}/${cause}/pr-${prNumber}/abc12345`,
  prompt: `Draft #${prNumber} is green with no verdict at its head.`, trust: INSIDE,
});
/** No engineer process runs and no standing address is listed, so a row's spare is named for the ROW: `worker-2131` (#2469). */
export const NO_ENGINEERS = agents({});
export const ROW_ORDER = {
  session: "engineers", cause: "ready-row-unclaimed", causeKey: "engineers/ready-row-unclaimed/2131",
  prompt: "Ready row #2131 is unclaimed.",
};

/** Every herdr and git call in the order it was made, so a test can say what happened BEFORE what. */
export type Events = string[];

export const REVIEW_ROOT = "/reviews-root";
export const PRIMARY = "/primary";
/** A head for pull request `pr` -- a 40-hex string, `gen` being which push it is. */
export const headOf = (pr: number, gen = 1) => `${String(gen).padStart(8, "d")}${String(pr).padStart(32, "0")}`;

/**
 * The reviewer path's seams for one test: herdr, git and the tree set, sharing an event log.
 * @param over the checkout failure this test asks for: `failFetch` or `failLink`, both off by default
 * @param over.failFetch make the fetch of the pull request's head fail
 * @param over.failLink make the dependency step fail
 */
export function world(over: { failFetch?: boolean; failLink?: boolean } = {}) {
  const events: Events = [];
  const fakeHerdr = recordingHerdr(events);
  const co = fakeCheckout(events, over);
  return { herdr: fakeHerdr, co, events, deps: { run: fakeHerdr.run, checkout: co.seams } };
}

/** What one fake checkout holds: its event log, the trees and refs it has made, and the failures asked for. */
type CheckoutState = {
  events: Events;
  trees: Map<string, string>;
  gen: Map<number, number>;
  refs: Set<number>;
  failFetch: boolean;
  failRemove: boolean;
  failLink: boolean;
};

/**
 * A `git` and a filesystem that behave as the checkout path needs and record what was asked, in the same event log
 * as herdr. NOTHING here touches a disk: a checkout is a set of paths and the head each one is at.
 * @param events the event log, shared with herdr
 * @param given the failures to inject, all off by default
 * @param given.failFetch make the fetch of the pull request's head fail
 * @param given.failRemove make removing a checkout fail
 * @param given.failLink make the dependency step fail
 */
export function fakeCheckout(events: Events = [], { failFetch = false, failRemove = false, failLink = false } = {}) {
  const state: CheckoutState = { events, trees: new Map(), gen: new Map(), refs: new Set(), failFetch, failRemove, failLink };
  const git = (_cmd: string, args: string[]) => {
    state.events.push(`git ${args.join(" ")}`);
    return answerGit(state, args);
  };
  const link = ({ path }: { path: string }) => answerLink(state, path);
  return { git, trees: state.trees, refs: state.refs, exists: (path: string) => state.trees.has(path),
    push: (pr: number) => state.gen.set(pr, (state.gen.get(pr) ?? 1) + 1),
    seams: { git, link, exists: (path: string) => state.trees.has(path), root: REVIEW_ROOT, repoRoot: PRIMARY } };
}

function answerGit(state: CheckoutState, args: string[]) {
  const line = args.join(" ");
  const pr = Number(/pr-(\d+)/.exec(line)?.[1] ?? 0);
  if (line.includes(" fetch ")) return fetchPullHead(state, line);
  if (line.includes("rev-parse --verify")) return `${headOf(pr, state.gen.get(pr) ?? 1)}\n`;
  if (line.includes("worktree add")) return addTree(state, args);
  if (line.includes(" checkout ")) return checkoutTree(state, args);
  if (line.endsWith("rev-parse HEAD")) return `${state.trees.get(args[1])}\n`;
  if (line.includes("worktree remove")) return removeTree(state, args);
  if (line.includes("update-ref -d")) return dropRef(state, pr);
  throw new Error(`unexpected git ${line}`);
}

function fetchPullHead(state: CheckoutState, line: string) {
  if (state.failFetch) throw new Error("fatal: couldn't find remote ref refs/pull/x/head\nmore");
  state.refs.add(Number(/pull\/(\d+)\/head/.exec(line)?.[1]));
  return "";
}

function addTree(state: CheckoutState, args: string[]) {
  state.trees.set(args[args.length - 2], args[args.length - 1]);
  return "";
}

function checkoutTree(state: CheckoutState, args: string[]) {
  state.trees.set(args[1], args[args.length - 1]);
  return "";
}

function removeTree(state: CheckoutState, args: string[]) {
  if (state.failRemove) throw new Error("fatal: cannot remove: locked\nmore");
  state.trees.delete(args[args.length - 1]);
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
  const run = (args: string[]) => {
    calls.push(args);
    events.push(`herdr ${args.join(" ")}`);
    return herdrAnswer(args, pane(args));
  };
  const said = (verb: string) => calls.map((c) => c.join(" ")).filter((s) => s.includes(verb));
  return { calls, run, said, events };
}

function herdrAnswer(args: string[], answered: string | null) {
  if (answered !== null) return answered;
  if (args.join(" ").includes("workspace create")) {
    return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
  }
  return "{}";
}

/**
 * A `git` on PATH for the process tests: it logs every call, answers the head, makes a tree on `worktree add` and
 * removes it on `worktree remove` -- so the checkout the tick makes is a real directory the test can look for.
 * @param dir the directory the stub is written into, which the test puts on PATH
 */
export function writeGitStub(dir: string) {
  writeFileSync(join(dir, "git"), gitStubScript(dir));
  chmodSync(join(dir, "git"), STUB_MODE);
}

function gitStubScript(dir: string) {
  return `#!/bin/sh
echo "$*" >> ${join(dir, "git-calls")}
case "$*" in
  *"rev-parse --verify"*) echo 0123456789abcdef0123456789abcdef01234567 ;;
  *"rev-parse HEAD"*) echo 0123456789abcdef0123456789abcdef01234567 ;;
  *"worktree add"*) for a; do p2=$p1; p1=$a; done; mkdir -p "$p2/packages/a" && echo '{"name":"@a11ign/a"}' > "$p2/packages/a/package.json" ;;
  *"worktree remove"*) for a; do last=$a; done; rm -rf "$last" ;;
  *) : ;;
esac
`;
}
