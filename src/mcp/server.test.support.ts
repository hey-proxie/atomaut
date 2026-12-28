/** Test support: the host file, the message and the fake board's close that `server.test.ts` and its end-to-end file share. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ClosableBoard, PendingRun } from "./server.test.support.types.ts";

export const rpc = (id: number, method: string, parameters: Record<string, unknown> = {}) => ({ jsonrpc: "2.0", id, method, params: parameters });

/** What `run` answers, with the served `board` closed after it, however it ended. */
export async function closingAfter<T>(board: Readonly<ClosableBoard>, run: PendingRun<T>): Promise<T> {
  try {
    return await run();
  } finally {
    await board.close();
  }
}

/** A host file in `stateDirectory` that names the board on `port`, and its page on `uiPort` when given. */
export function hostFileOn(port: number, stateDirectory: string, uiPort?: number): string {
  const host = join(stateDirectory, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { "agent-org": "/r/agent-org" }, stateDir: stateDirectory, tickets: { port, uiPort } }));
  return host;
}
