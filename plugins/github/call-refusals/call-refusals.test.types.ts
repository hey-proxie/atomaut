import type { ExecOptions } from "../../../src/plugins/manifest/dependencies.types.ts";

/** One call a probe made: its arguments and its options. */
export type Probed = Readonly<{ arguments_: readonly string[]; options?: ExecOptions }>;
