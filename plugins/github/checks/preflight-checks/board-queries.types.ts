import type { Owner } from "../preflight-checks.types.ts";

/** The answer to the read of one board of an owner, keyed by the kind of owner asked. */
export type BoardNodeAnswer = Record<string, { projectV2: unknown }>;

/** The answer to the read of who a login is. */
export type OwnerAnswer = { repositoryOwner: { id: string; __typename: Owner["kind"] } | null };
