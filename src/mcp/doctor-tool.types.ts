import type { BoardClient } from "./board-client.types.ts";

/** What `doctor` needs: the board. */
export type DoctorDeps = Readonly<{ board: BoardClient }>;
