/** The words a run uses for a move: each tool with the version it leaves and the version it reads. */
import type { Tool, Versions } from "./index.types.ts";

export const pairs = (tools: readonly Tool[], from: Versions, to: Versions): string => tools.map((t) => `${t} ${from[t]}->${to[t]}`).join(", ");
