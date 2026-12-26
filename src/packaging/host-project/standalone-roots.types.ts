/** The tool's `src` laid out as the standalone repository lays it out: `source` is that `src`, and `aboveTool` is the scratch directory holding its `tool` folder. */
export type StandaloneTree = { source: string; aboveTool: string };

/** One module's root-derived value, as the child prints it. `answer` runs in the child with the module imported as `m`. */
export type Module = {
  name: string; file: string; answer: string; expectedInFixture: (checkout: string) => unknown; expectedInTree: unknown;
};

/** One entry of the lane-ownership file, read for its lane name. */
export type LaneRow = { lane: string };
