import type { BoardClient } from "./board-client.types.ts";

/** What `config` needs: the board. */
export type ConfigDependencies = Readonly<{ board: BoardClient }>;
