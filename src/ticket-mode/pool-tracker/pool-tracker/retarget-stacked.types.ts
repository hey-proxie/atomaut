import type { FoundMember } from "../../pool-base-merge/pool-found-stack.types.ts";
import type { RestackSayer } from "../pool-tracker.types.ts";

/** The state one pass shares: the default branch of each repository, and the once-only restack message. */
export type RestackPass = { defaults: Map<string, string>; sayCannotRestack: RestackSayer };

/** The inputs of the base sweep of a run: its open pull requests, the stack members found and the default branches. */
export type BaseSweepRequest = { urls: readonly string[]; members: readonly FoundMember[]; defaults: Map<string, string> };
