/**
 * One direct read of `/api/host` (HEY-660), with the board's key as every tool reads it. It says `ready` before it reads, and whether it was answered after; nothing of the answer.
 */
import { readBoardClients } from "../../../src/mcp/board/board-client.ts";
import type { BoardClient } from "../../../src/mcp/board/board-client.types.ts";
import { readHost } from "../../../src/mcp/board/board-reads.ts";

const { board } = readBoardClients();
process.stdout.write("ready\n");
const isOk = await isAnswered(board);
process.stdout.write(`${JSON.stringify({ isOk })}\n`);

/** Whether `client` answers the read of the host. */
async function isAnswered(client: BoardClient): Promise<boolean> {
  try {
    await readHost(client);
    return true;
  } catch {
    return false;
  }
}
