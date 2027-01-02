/** Types of `queue-own.ts`. */
import type { readChoice } from "../../read-routes.ts";
import type { createBoard } from "../../server/create-board.ts";

type Board = ReturnType<typeof createBoard>;

export type OwnQueueing = Readonly<{
  store: Board["store"]; queueWritten: Board["queueWritten"]; stateDir: string;
  choice: () => Pick<ReturnType<typeof readChoice>, "model" | "effort">;
}>;
