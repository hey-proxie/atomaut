import type { Ensured } from "../codex-trust.types.ts";

/** The options of the trusting port: the repository root Codex is asked to trust (null for none), and what Codex answers. */
export type TrustingPortOptions = { bare?: boolean; answer: (root: string) => Ensured };
