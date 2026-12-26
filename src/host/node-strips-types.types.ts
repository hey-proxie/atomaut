/** A `node` binary and the units that name it, by unit name. */
export type NodeBinary = { binary: string, callers: string[] };

/** `feature` is what the binary printed; `unreadable` is why it printed nothing (never both). */
export type NodeStripReading = NodeBinary & ({ feature: string, unreadable?: undefined } | { feature?: undefined, unreadable: string });

/** `unlisted` is why the rendered units could not be listed, so the PATH `node` is all that was asked: a clear then is not "every node strips". */
export type NodeStripFact = { readings: NodeStripReading[], unlisted?: string };

/** A rendered unit: its file name and its text. */
export type Unit = { name: string, text: string };

/** The units, or why they could not be listed (a project that declares no `units` block, a host file that will not load). */
export type UnitsOrWhy = { units: Unit[], unlisted?: undefined } | { units: Unit[], unlisted: string };

/** Asks a binary what `process.features.typescript` prints for it, and answers the text. */
export type BinaryRunner = (binary: string) => string;

/** The seams `readNodeStrips` takes: the units, the way a binary is asked, the environment and the home directory. */
export type ReadNodeStripsOptions = { units?: Unit[]; run?: BinaryRunner; env?: NodeJS.ProcessEnv; home?: string };

/** The inputs of `binariesToAsk`: the PATH's `node`, the units and the home directory. */
export type BinariesToAskOptions = { pathNode: string | null, units: Unit[], home?: string };

/** The inputs of `nodeOnPath`: the environment whose PATH is searched, and whether a path can be run. */
export type NodePathOptions = { env?: NodeJS.ProcessEnv; isExecutable?: (path: string) => boolean };

/** A reading that can trip: its signal and its status. */
export type TrippableReading = { signal: string; status: string };

/** The stand-in for `readNodeStrips` a test passes in, which answers anything. */
export type NodeStripsSeam = () => unknown;

/** An order with the prompt it is shown with, as a test reads it back. */
export type OrderWithPrompt = { subject: string; prompt: string };

/** An order known by its subject alone. */
export type OrderSubject = { subject: string };

/** What a stand-in `node` of the unit test prints, and the status it exits with. */
export type Answer = { printed: string; status: number };
