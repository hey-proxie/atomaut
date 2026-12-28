import type { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import type { AppIdentity } from "../host/host-config.ts";
import type { HostConfig } from "./shipped-unit-texts-and-declarations.ts";

/** Where the identity proof readings file is found: the host config, the home directory to use instead of the environment's, or the environment. */
export type ProofFileLocation = { host?: HostConfig; home?: string; env?: Record<string, string | undefined>; };

/** What a widening check reads: the host, the canary repository's name, the file the readings are kept in, and the file reader. */
export type WideningCheck = { host: HostConfig; canary: string; file: string; read?: typeof readFileSync; };

/** What a reading must prove: the canary repository's name and the role's app identity. */
export type ProofTarget = { canary: string; identity: Readonly<AppIdentity>; };

/** The file system calls that write a reading: the readings file, and the reader, directory maker, writer, mode setter and renamer used for it. */
export type ProofRecordingSeams = { file: string; read?: typeof readFileSync; mkdir?: typeof mkdirSync; write?: typeof writeFileSync; chmod?: typeof chmodSync; rename?: typeof renameSync; };

/** One reading of a canary's effect. `reviewDecisionBefore` and `reviewDecisionAfter` are the PR's `reviewDecision` either side of the approval. */
export type IdentityProofReading = { who: string; repository: string; pr: number; reviewDecisionBefore: string | null;
  reviewDecisionAfter: string | null; at: string; };

/** Either the role may widen, or it stays on `scope` and `missing` names the proof it lacks. */
export type WideningDecision = { widen: true; } | { widen: false; scope: string; missing: string; };
