// @ts-check
/**
 * What was running in a stretch of a CPU profile. A thread blocked in the kernel is sampled only when the call returns, so a gap between two samples belongs to the sample that ends it.
 */
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

import { SEAMS } from "../instance-health/blocking-ledger.ts";
import type { CallTimes, CpuProfile, Gap, NamedStack, ProfileNode, ProfileStretch, ProfileTree, TimeOf, TimesByFrames } from "./loop-holds.types.ts";

/** What is said of a hold no JavaScript frame was sampled in: V8's own work, such as collecting garbage, or a gap only the watcher's own sample ends. */
export const NO_FRAME = "no JavaScript frame";
/** How many frames of ours a name has. */
const FRAMES = 3;
/** V8's own entries, which are no function. */
const NOT_A_FUNCTION: ReadonlySet<string> = new Set(["(root)", "(program)", "(garbage collector)"]);
/** The modules that only pass a call on, which are never the caller: the ledger's wrapper of each synchronous spawn, and the modules the ledger itself steps over, as the URLs of this checkout's own files. */
const PASSES_ON: ReadonlySet<string> = new Set([...SEAMS, "src/ticket-mode/instance-health/blocking-ledger.ts"].map((path) => new URL(`../../../${path}`, import.meta.url).href));
/** The watcher's own folder. A sample taken in it, with no other frame of ours, ends a gap the watcher did not sample: a stopped process, or the profiler starting. */
const WATCHER = new URL(".", import.meta.url).href;

/**
 * What held the thread over the held `stretch` of its CPU `profile`: the call, and up to three frames of ours, their paths made relative to `root`, as `lstatSync at src/a.ts:105 < src/b.ts:142`. The frames with the most
 * time are named, and of their calls the one with the most. A frame's line is the one its function starts on. PURE.
 */
export function runningIn(profile: CpuProfile, stretch: ProfileStretch, root: string): string {
  const [frames, calls] = longestOf(timesByFrames(profile, stretch, root), totalOf) ?? ["", new Map<string, number>()];
  const call = longestOf(calls, (time) => time)?.[0] ?? NO_FRAME;
  return frames === "" ? call : `${call} at ${frames}`;
}

/**
 * The call each node in `sampled` of a profile's `nodes` is counted as, with the nearest frame of ours under `root`, by node id. A node that is idle has none. PURE.
 */
export function callsOf(nodes: readonly ProfileNode[], sampled: readonly number[], root: string): Map<number, string> {
  const tree = treeOf(nodes);
  return new Map(sampled.flatMap((id) => {
    const named = namedStack(stackOf(tree, id), root);
    if (named === null) return [];
    const [nearest] = named.frames.split(" < ", 1);
    return [[id, nearest === "" ? named.call : `${named.call} at ${nearest}`] as const];
  }));
}

/** How long of the held `stretch` of a `profile` the thread was idle, in µs. PURE. */
export function idleIn(profile: CpuProfile, stretch: ProfileStretch): number {
  const idle = new Set(profile.nodes.filter(({ callFrame }) => callFrame.functionName === "(idle)").map(({ id }) => id));
  const times = timeOfNodes(profile, stretch);
  return idle.values().reduce((sum, id) => sum + (times.get(id) ?? 0), 0);
}

const totalOf = (calls: CallTimes): number => calls.values().reduce((sum, time) => sum + time, 0);

function longestOf<Value>(entries: ReadonlyMap<string, Value>, timeOf: TimeOf<Value>): [string, Value] | undefined {
  return entries.entries().toArray().toSorted((a, b) => timeOf(b[1]) - timeOf(a[1]))[0];
}

/** The time of each call of the held `stretch` of a `profile`, under the frames of ours it was made from, their paths made relative to `root`. */
function timesByFrames(profile: CpuProfile, stretch: ProfileStretch, root: string): TimesByFrames {
  const tree = treeOf(profile.nodes);
  const byFrames = new Map<string, Map<string, number>>();
  timeOfNodes(profile, stretch).forEach((time, id) => addTime(byFrames, namedStack(stackOf(tree, id), root), time));
  return byFrames;
}

function addTime(byFrames: Map<string, Map<string, number>>, stack: NamedStack | null, time: number): void {
  if (stack === null) return;
  const calls = byFrames.get(stack.frames) ?? new Map<string, number>();
  byFrames.set(stack.frames, calls.set(stack.call, (calls.get(stack.call) ?? 0) + time));
}

/** How long each node of `profile` was sampled for between `from` and `to`. */
function timeOfNodes(profile: CpuProfile, { from, to }: ProfileStretch): Map<number, number> {
  const times = new Map<number, number>();
  for (const { id, since, until } of gapsOf(profile)) addWithin(times, id, Math.min(until, to) - Math.max(since, from));
  return times;
}

/** Each sample of `profile` with the gap it ends. */
function gapsOf(profile: CpuProfile): Gap[] {
  const { samples = [], timeDeltas = [], startTime } = profile;
  let at = startTime;
  return samples.map((id, index) => ({ id, since: at, until: (at += timeDeltas[index] ?? 0) }));
}

function addWithin(times: Map<number, number>, id: number, within: number): void {
  if (within > 0) times.set(id, (times.get(id) ?? 0) + within);
}

/** The `nodes` of a profile by id, and each one's parent. */
function treeOf(nodes: readonly ProfileNode[]): ProfileTree {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parents = new Map(nodes.flatMap((node) => (node.children ?? []).map((child) => [child, node] as const)));
  return { byId, parents };
}

/** The stack of the node `id`, itself first, found in a tree's nodes `byId` and their `parents`. */
function stackOf({ byId, parents }: ProfileTree, id: number): ProfileNode[] {
  const stack: ProfileNode[] = [];
  for (let node = byId.get(id); node !== undefined; node = parents.get(node.id)) stack.push(node);
  return stack;
}

/**
 * A `stack`, nearest frame first, as its call and our frames under `root`; null for an idle thread, which holds nothing. The call is the one our nearest frame made, or that frame's own function when it was computing
 * itself.
 */
function namedStack(stack: readonly ProfileNode[], root: string): NamedStack | null {
  if (stack[0]?.callFrame.functionName === "(idle)") return null;
  const functions = stack.filter((node) => !NOT_A_FUNCTION.has(node.callFrame.functionName) && !PASSES_ON.has(node.callFrame.url));
  const nearest = functions.findIndex(isOurs);
  if (functions.some(isWatcher) && functions.filter(isOurs).every(isWatcher)) return { call: NO_FRAME, frames: "" };
  if (nearest === -1) return { call: functions[0] === undefined ? NO_FRAME : functionOf(functions[0]), frames: "" };
  const frames = functions.filter(isOurs).slice(0, FRAMES).map((node) => placeOf(node, root));
  return { call: functionOf(functions[Math.max(0, nearest - 1)]), frames: frames.join(" < ") };
}

const isWatcher = ({ callFrame: { url } }: ProfileNode): boolean => url.startsWith(WATCHER);

const isOurs = ({ callFrame: { url } }: ProfileNode): boolean => url.startsWith("file:") && !url.includes("/node_modules/");

const functionOf = ({ callFrame }: ProfileNode): string => callFrame.functionName || "an anonymous function";

const placeOf = ({ callFrame }: ProfileNode, root: string): string => `${relative(root, fileURLToPath(callFrame.url))}:${callFrame.lineNumber + 1}`;
