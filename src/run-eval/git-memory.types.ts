import type { Git } from "./sandbox.types.ts";

/** A commit's files, name to text. */
export type Files = Readonly<Record<string, string>>;

/** The source's commits, the bare origins fetched into, and what each tree has staged. */
export type State = { commits: Readonly<Record<string, Files>>; origins: Map<string, Files>; staged: Map<string, Files> };

/** A world the contract runs against: its git, the source repository and the base commit a clone starts from. */
export type World = { git: Git; source: string; base: string };

/** Makes a world for one case: each case of the contract makes its own, so no case sees another's repository. */
export type MakeWorld = () => World;

/** The arguments of a stand-in fetch: the origins and commits it answers from, the directory it runs in and the refspec it fetches. */
export type FetchRequest = { origins: Map<string, Files>; commits: Readonly<Record<string, Files>>; cwd: string; refspec: string };

/** One file's text before and after a change, for its diff. */
export type FileTexts = { before: string; after: string };
