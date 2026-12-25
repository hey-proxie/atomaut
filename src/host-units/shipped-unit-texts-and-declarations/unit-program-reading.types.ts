import type { existsSync } from "node:fs";

/** The options of `entriesFromCommand`: the repository root, its npm scripts, the file check, and the unit's working directory. */
export type EntriesFromCommandOptions = { repoRoot?: string; scripts?: Record<string, string>; exists?: typeof existsSync; cwd?: string; };

/** The options of `programCandidates`: the repository root, its npm scripts, the unit's working directory, and the home directory. */
export type ProgramCandidatesOptions = { repoRoot?: string; scripts?: Record<string, string>; cwd?: string; home?: string; };

/** The folders a shell command's paths are read against: the repository, the unit's working directory, and the home. */
export type ScriptBases = { repoRoot: string; cwd: string | undefined; home: string };

/** What one walk of a command has found so far: the files, the scripts already followed, and the folders read against. */
export type FollowState = { entries: string[]; seen: Set<string>; scripts: Record<string, string>; bases: ScriptBases };

/** What one stage of a shell command runs: the files it names, or the package script it runs. */
export type StageRuns = { files: string[] } | { script: string };
