import type { ShellToken } from "./shell-segments.ts";

/** The token of a text past its space, and the place it ends. */
export type TokenRead = { token: ShellToken; end: number };
