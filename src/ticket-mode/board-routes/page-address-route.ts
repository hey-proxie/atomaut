// @ts-check
import type { Exposure } from "../../plugins/contracts/exposure.types.ts";

/** What `GET /api/page-address` answers: the page's address (null when the board cannot name it, with why), and whether it is reached over the tailnet or only on this machine's loopback. */
export type PageAddress = Readonly<{ page: string | null; reach: "tailnet" | "loopback"; why?: string }>;

/** What the route reads through: the board's own reckoning of its page's address, absent on a board that makes none. */
export type PageAddressRouteDeps = Readonly<{ pageAddress?: () => Promise<PageAddress> }>;

/** Why a served page has no address: the exposure cannot name this machine. */
export const UNNAMED_PAGE = "the exposure serves the board's page but cannot name this machine (is it running?): run atomaut doctor";

/**
 * The address of the page served on loopback port `uiPort`, under `exposure`: the last of its origins for the page's port, so a page on 443 is named by the bare name, followed by `/`; the loopback address when the
 * exposure serves nothing; no address, with why, when it serves but cannot name this machine. It is worked out as the terminal's address is (`terminalAddress()` in `server.ts`).
 */
export async function pageAddressOf(exposure: Exposure | undefined, uiPort: number): Promise<PageAddress> {
  const ports = exposure?.ports() ?? null;
  if (exposure === undefined || ports === null) return { page: `http://127.0.0.1:${uiPort}/`, reach: "loopback" };
  const name = await exposure.machineName();
  const origin = name === null ? undefined : exposure.origins({ name, port: ports.ui }).at(-1);
  return origin === undefined ? { page: null, reach: "tailnet", why: UNNAMED_PAGE } : { page: `${origin}/`, reach: "tailnet" };
}

/**
 * `GET /api/page-address`: the address of the board's page. Undefined for any other request, and on a board that makes no address, so the board's own 404 answers it. A pairing code is
 * for one board's page, so `atomaut mcp`'s `pair_code` reads this first and every code names the page it pairs. The ticket hook refuses this path to every run (`BOARD_PAIR_ROUTE_REFUSAL`).
 * @param deps the board's own reckoning of its page's address, when it makes one
 * @param method the request's method
 * @param path the request's path
 */
export async function pageAddressRoute(deps: PageAddressRouteDeps, method: string, path: string): Promise<[number, unknown] | undefined> {
  if (method !== "GET" || path !== "/api/page-address" || deps.pageAddress === undefined) return undefined;
  return [200, await deps.pageAddress()];
}
