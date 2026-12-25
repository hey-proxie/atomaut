import type { HostConfig } from "../shipped-unit-texts-and-declarations.ts";
import type { defaultGitConfig } from "./git-identity-notes.ts";

/** The options of `credentialHelperDrift`: the folder of the wrapper, the global file and its reader, and the host, for tests. */
export type CredentialHelperDependencies = { scriptDir?: string; gitConfigPath?: string; gitConfig?: typeof defaultGitConfig; host?: HostConfig; };

/** What the helper drift check needs: the values git gives, and where they came from. */
export type HelperFindingsInput = { values: string[] | null; scriptDirectory: string; gitConfigPath: string; };

/** The helper that git would really run, as the divergence finding describes it. */
export type DivergedHelperInput = { gitConfigPath: string; effective: string[]; scriptDirectory: string; remedy: string; };

/** The part of a failed `git` run that says whether git gave an answer. */
export type GitExitFailure = { status?: number };
