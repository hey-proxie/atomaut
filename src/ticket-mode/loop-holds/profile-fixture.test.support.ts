/** Made CPU profiles for the naming and watcher tests. */
import { present } from "../../lib/present.ts";
import type { CpuProfile } from "./loop-holds.types.ts";
import type { MadeNode, MadeSample } from "./profile-fixture.test.support.types.ts";

/** Each made function: its name as V8 gives it, its address and the line it starts on, counted from 0. */
const FUNCTIONS: Record<string, readonly [string, string, number]> = {
  "(idle)": ["(idle)", "", -1],
  "(garbage collector)": ["(garbage collector)", "", -1],
  "(program)": ["(program)", "", -1],
  anonymous: ["", "file:///checkout/src/spin.ts", 8],
  lstatSync: ["lstatSync", "node:fs", 1],
  readFileSync: ["readFileSync", "node:fs", 1],
  parse: ["parse", "", -1],
  library: ["parseYaml", "file:///checkout/node_modules/yaml/index.js", 0],
  found: ["readFound", "file:///checkout/src/found.ts", 104],
  gather: ["gather", "file:///checkout/src/gather.ts", 141],
  spin: ["spin", "file:///checkout/src/spin.ts", 4],
  one: ["one", "file:///checkout/src/one.ts", 0],
  two: ["two", "file:///checkout/src/two.ts", 0],
  three: ["three", "file:///checkout/src/three.ts", 0],
  ledger: ["timed", new URL("../instance-health/blocking-ledger.ts", import.meta.url).href, 87],
  seam: ["run", new URL("../../plugins/programs/real-seams.ts", import.meta.url).href, 9],
  execFileSync: ["execFileSync", "node:child_process", 1],
  tick: ["tick", new URL("watcher.ts", import.meta.url).href, 0],
};
/** What calls a made function when a stack does not say. */
const CALLERS: Record<string, readonly string[]> = { found: ["gather"] };

/**
 * A profile of `samples`, each a stack written leaf first (`lstatSync > found`) and the ms since the sample before it.
 * @param samples the samples, oldest first
 */
export function profileOf(samples: readonly MadeSample[]): CpuProfile {
  const tree = new MadeTree();
  const ids = samples.map(([stack]) => tree.nodeOf(pathOf(stack)));
  const timeDeltas = samples.map(([, ms]) => ms * 1000);
  return { nodes: tree.nodes, samples: ids, timeDeltas, startTime: 0, endTime: timeDeltas.reduce((sum, each) => sum + each, 0) };
}

/** A `stack` written leaf first, as the path of its functions from the root. */
function pathOf(stack: string): string[] {
  const frames = stack.split(" > ");
  return [...frames, ...(CALLERS[present(frames.at(-1), "the last frame of the stack")] ?? [])].toReversed();
}

/** The nodes of a made profile, made as their paths are asked for. */
class MadeTree {
  readonly nodes: MadeNode[] = [{ id: 1, callFrame: { functionName: "(root)", url: "", lineNumber: -1 }, children: [] }];
  readonly #made = new Map<string, number>();

  nodeOf(path: readonly string[]): number {
    if (path.length === 0) return 1;
    const key = path.join(">");
    return this.#made.get(key) ?? present(this.#made.set(key, this.#make(path)).get(key), "the node made for the path");
  }

  #make(path: readonly string[]): number {
    const parent = this.nodeOf(path.slice(0, -1));
    const [functionName, url, lineNumber] = FUNCTIONS[present(path.at(-1), "the last function of the call path")];
    const id = this.nodes.length + 1;
    this.nodes.push({ id, callFrame: { functionName, url, lineNumber }, children: [] });
    this.nodes[parent - 1].children.push(id);
    return id;
  }
}
