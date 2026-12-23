// @ts-check
import type { PageAddress } from "../ticket-mode/page-address-route.ts";
import { type Args, DETAIL_SCHEMA, objectSchema, wantsDetail } from "./args.ts";
import { actionTool, CHANGES } from "./action-tools.ts";
import type { BoardClient } from "./board-client.ts";
import { detailText } from "./cap.ts";
import type { Tool, ToolAnswer } from "./protocol.ts";

/** What `pair_code` needs: the board, which names the page's address; the page, which mints the code; and the clock its `expiresAt` is read against. */
export type PairDeps = Readonly<{ board: BoardClient; page: BoardClient; now: () => number }>;

/** What the page's `POST /api/pair-code` answers: the code, and how many minutes it lasts. */
type PairCode = Readonly<{ code: string; minutes: number }>;

const MINUTE_MS = 60_000;

/**
 * The pair_code tool, over `deps`.
 * @param deps the board that names the page's address and the page that mints the code
 */
export function pairTools(deps: PairDeps): Tool[] {
  return [
    actionTool({ name: "pair_code", title: "Pairing code", annotations: CHANGES, inputSchema: objectSchema({ detail: DETAIL_SCHEMA }),
      description: "A one-time code that pairs a browser with this board's page: the code, how many minutes it lasts, and the address of the page it is for. Type it only into that address: another board refuses it. "
        + "A new code replaces the last one. Mints nothing when the board cannot name its page, and says why. Concise by default; detail: true answers { code, minutes, page, reach, expiresAt } as JSON." },
    (args) => pairCode(deps, args)),
  ];
}

/**
 * `pair_code(detail?)`: the page's address from the board, then a code from the page; refused, minting nothing, when the board cannot name its page.
 * Mints no code unless the board names its page, so no code goes out without the board it pairs.
 * It takes no confirm flag: the code is the page's own one-time state, which ticket:pair mints for the key's holder unasked.
 * @param deps the board that names the page's address and the page that mints the code
 * @param args the tool's arguments; detail true answers the code as JSON
 */
async function pairCode(deps: PairDeps, args: Args): Promise<ToolAnswer> {
  const address = (await deps.board.read("/api/page-address")) as PageAddress;
  if (address.page === null) return { text: `no code was made: ${address.why ?? "the board cannot name its page"}`, isError: true };
  const minted = (await deps.page.send("/api/pair-code", {})) as PairCode;
  if (!wantsDetail(args)) return { text: concisePairCode(minted, address.page, address.reach) };
  const expiresAt = new Date(deps.now() + minted.minutes * MINUTE_MS).toISOString();
  return { text: detailText({ code: minted.code, minutes: minted.minutes, page: address.page, reach: address.reach, expiresAt }) };
}

/**
 * The concise answer: the code, where and within how long to type it, and that another board refuses it. PURE.
 * @param minted the page's code and how many minutes it lasts
 * @param page the address of the page the code is for
 * @param reach how the page is reached, which says whether it is served on this machine's loopback only
 */
function concisePairCode(minted: PairCode, page: string, reach: PageAddress["reach"]): string {
  return [minted.code, whereLine(page, reach, minted.minutes), "A code typed into another board's page is refused there."].join("\n");
}

/**
 * The second line of the concise answer: where to type the code and within how long, or that the page is reached only on this machine's loopback. PURE.
 * @param page the address of the page the code is for
 * @param reach how the page is reached, which says whether it is served on this machine's loopback only
 * @param minutes how many minutes the code lasts
 */
function whereLine(page: string, reach: PageAddress["reach"], minutes: number): string {
  const where = reach === "loopback" ? `the board's page, which is served only on this machine's loopback, ${page},` : page;
  return `Type it into ${where} within ${minutes} minutes. It works once, on this board only.`;
}
