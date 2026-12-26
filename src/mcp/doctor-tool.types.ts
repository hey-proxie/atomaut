import type { BoardClient } from "./board-client.types.ts";

/** What `doctor` needs: the board. */
export type DoctorDependencies = Readonly<{ board: BoardClient }>;
