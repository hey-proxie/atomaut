// @ts-check
import type { PageAddress } from "../ticket-mode/board-routes/page-address-route.ts";
import { DETAIL_SCHEMA, objectSchema, isDetailWanted } from "./tool-arguments.ts";
import type { Args } from "./tool-arguments.types.ts";
import { actionTool, CHANGES } from "./action-tools.ts";
import type { BoardClient } from "./board-client.types.ts";
import { detailText } from "./cap.ts";
import type { Tool, ToolAnswer } from "./protocol.ts";

/** What `pair_code` needs: the board, which names the page's address; the page, which mints the code; and the clock its `expiresAt` is read against. */
export type PairDeps = Readonly<{ board: BoardClient; page: BoardClient; now: () => number }>;

/** What the page's `POST /api/pair-code` answers: the code, and how many minutes it lasts. */
type PairCode = Readonly<{ code: string; minutes: number }>;

const MINUTE_MS = 60_000;

/**
 * The pair_code tool, over `dependencies`. No `confirm: true` is asked: the page mints the code unasked, as `ticket:pair` does for the key's holder, and the code is a one-time one that lasts ten minutes.
 * @param dependencies the board and the page the tool reads and mints from
 */
export function pairTools(dependencies: PairDeps): Tool[] {
  return [
    actionTool({ name: "pair_code", title: "Pairing code", annotations: CHANGES, inputSchema: objectSchema({ detail: DETAIL_SCHEMA }),
      description: "A one-time code that pairs a browser with this board's page: the code, how many minutes it lasts, and the address of the page it is for. Type it only into that address: another board refuses it. "
        + "A new code replaces the last one. Mints nothing when the board cannot name its page, and says why. Concise by default; detail: true answers { code, minutes, page, reach, expiresAt } as JSON." },
    (commandArguments) => pairCode(dependencies, commandArguments)),
  ];
}

/**
 * `pair_code(detail?)`: the page's address from the board, then a code from the page; refused, minting nothing, when the board cannot name its page.
 * The address comes first so that a code always names the board it pairs, and the code is asked of the page because the page's service holds it in memory.
 * @param dependencies the board and the page
 * @param commandArguments the tool arguments: detail
 */
async function pairCode(dependencies: PairDeps, commandArguments: Args): Promise<ToolAnswer> {
  const address = (await dependencies.board.read("/api/page-address")) as PageAddress;
  if (address.page === null) return { text: `no code was made: ${address.why ?? "the board cannot name its page"}`, isError: true };
  const minted = (await dependencies.page.send("/api/pair-code", {})) as PairCode;
  if (!isDetailWanted(commandArguments)) return { text: concisePairCode(minted, address.page, address.reach) };
  const expiresAt = new Date(dependencies.now() + minted.minutes * MINUTE_MS).toISOString();
  return { text: detailText({ code: minted.code, minutes: minted.minutes, page: address.page, reach: address.reach, expiresAt }) };
}

/**
 * The concise answer: the code, where and within how long to type it, and that another board refuses it. PURE.
 * @param minted the code and its minutes, as the page minted them
 * @param page the address of the page the code is typed into
 * @param reach how the page is reached: tailnet or loopback
 */
function concisePairCode(minted: PairCode, page: string, reach: PageAddress["reach"]): string {
  return [minted.code, whereLine(page, reach, minted.minutes), "A code typed into another board's page is refused there."].join("\n");
}

/**
 * The second line of the concise answer: where to type the code and within how long, or that the page is reached only on this machine's loopback. PURE.
 * @param page the address of the page the code is typed into
 * @param reach how the page is reached: tailnet or loopback
 * @param minutes how many minutes the code lasts
 */
function whereLine(page: string, reach: PageAddress["reach"], minutes: number): string {
  const where = reach === "loopback" ? `the board's page, which is served only on this machine's loopback, ${page},` : page;
  return `Type it into ${where} within ${minutes} minutes. It works once, on this board only.`;
}
