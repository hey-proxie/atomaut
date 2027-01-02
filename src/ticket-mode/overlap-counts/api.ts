/** module: the overlap rule's readers as one checkout has them, so that two checkouts can be asked the same questions (HEY-716). */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { OverlapApi } from "./api.types.ts";

const MODULES = [
  "board-view/file-holds/overlap-hold.ts",
  "board-view/file-holds/overlap-reserve.ts",
  "board-view/file-holds/overlap-stack.ts",
  "board-view/waits/wait-cycles.ts",
  "board-view/waits-on.ts",
  "queue-store/queue/starts.ts",
];

/**
 * The readers of the checkout at `root`.
 * @param root the checkout's folder
 */
export async function overlapApiOf(root: string): Promise<OverlapApi> {
  const loaded = await Promise.all(MODULES.map((path) => import(pathToFileURL(join(root, "src", "ticket-mode", path)).href) as Promise<object>));
  return Object.assign({}, ...loaded) as OverlapApi;
}
