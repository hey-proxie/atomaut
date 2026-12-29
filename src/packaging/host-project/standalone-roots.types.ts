/** The tool's `src` laid out as the standalone repository lays it out: `source` is that `src`, and `aboveTool` is the scratch directory holding its `tool` folder. */
export type StandaloneTree = { source: string; aboveTool: string };

/** What a module's in-tree value is told from: the project's checkout, and the snapshot directory of it. */
export type InTree = { repository: string; snapshotDirectory: string };

/** One module's root-derived value. `load` imports the module by a literal path, so a test runner gives the one instance a stand-in reaches; `read` is given the module imported; the end-to-end file prints it into a child, so it names nothing outside itself. */
export type Module = {
  name: string; file: string; load: () => Promise<unknown>; read(loaded: unknown): unknown; expectedInFixture: (checkout: string) => unknown; expectedInTree: (tree: InTree) => unknown;
};

/** A {@link Module} as it is written, where `read` is given the type `load` answers. */
export type TypedModule<Loaded> = Omit<Module, "load" | "read"> & { load: () => Promise<Loaded>; read: (loaded: Loaded) => unknown };

/** The part of a host file that says where its projects are. */
export type HostProjects = { primary: string; projects: { id: string; checkout: string }[] };

/** One entry of the lane-ownership file, read for its lane name. */
export type LaneRow = { lane: string };
