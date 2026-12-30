import type { Environment } from "../paths.types.ts";
import type { Warn } from "./index.types.ts";

/** The seams of the move into a declared state directory: the home to move under, the update's environment and where warnings go. */
export type DeclaredStateSeams = { home: string; environment: Environment; warn: Warn };

/** One folder whose entries move: from the default state directory into the same folder of the `declared` one, a new one made with `mode`. */
export type FolderMove = { from: string; to: string; declared: string; mode: number };

/** Closes a server a test listens with. */
export type Closing = () => void;
