/** Test support: the host file, the message and the fake board's close that `server.test.ts` and its end-to-end file share. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export const rpc = (id: number, method: string, params: Record<string, unknown> = {}) => ({ jsonrpc: "2.0", id, method, params });

/** What `run` answers, with the served `board` closed after it, however it ended. */
export async function closingAfter<T>(board: Readonly<{ close: () => Promise<void> }>, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } finally {
    await board.close();
  }
}

/** A host file in `stateDir` that names the board on `port`, and its page on `uiPort` when given. */
export function hostFileOn(port: number, stateDir: string, uiPort?: number): string {
  const host = join(stateDir, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { "agent-org": "/r/agent-org" }, stateDir, tickets: { port, uiPort } }));
  return host;
}
