/** What the test of a growing break check hands its `budget run`. */
import type { CommandDependencies } from "../ticket-mode/jobserver/index.types.ts";

/** Where break-check is run, what its output is told to, the `dependencies` it asks the board over, and what is done before each ask. */
export type Inside = Readonly<{ cwd: string; print: (text: string) => void; dependencies: CommandDependencies; beforeAsk: (count: number) => void }>;

/** Whether the other lease is released before the second ask. */
export type Beside = Readonly<{ isReleased: boolean }>;
