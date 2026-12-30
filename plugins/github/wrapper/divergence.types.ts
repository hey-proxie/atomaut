import type { WrapperInputs } from "../../../src/plugins/contracts/code-host.ts";

/** A wrapper found on disk, with the target it was found at and the identity it names. */
export type FoundWrapper = { target: string; installed: string | null };

/** The inputs of a divergent-roles check: the expected and installed wrapper text, and the target. */
export type DivergentRolesInput = { inputs: WrapperInputs; target: string; installed: string; expected: string };
