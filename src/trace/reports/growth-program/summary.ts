/**
 * The table's numbers: growth by tool, by command and by session.
 */

import type { Request, RequestKey,Tally } from "../growth.types.ts";
import { commandOf } from "./command-name.ts";

/**
 * The table's numbers: growth by tool and by session over the main-thread requests that HAVE a growth, and a count of each reason one does not. A request with no growth adds nothing
 * to any total and is counted apart, so a share is a share of what could be read, and `coverage` says how much that was.
 * @param requests the requests read, main thread and sidechains alike
 */
export function summarise(requests: Request[]) {
  const main = requests.filter((request) => request.thread === "main");
  const read = main.filter((request) => request.growth !== null);
  const tokens = read.reduce((sum, request) => sum + (request.growth ?? 0), 0);
  const bash = read.filter((request) => request.tool === "Bash");
  const bashTokens = bash.reduce((sum, request) => sum + (request.growth ?? 0), 0);
  return {
    requests: main.length, read: read.length, tokens, coverage: main.length === 0 ? 0 : read.length / main.length, notDerivable: reasonCountsOf(main),
    sidechainRequests: requests.length - main.length, byTool: rankBy(totalsBy(read, (request) => request.tool ?? ""), tokens),
    bashTokens, bashRequests: bash.length, byCommand: rankBy(totalsBy(bash, commandOf), bashTokens), bySession: rankBy(totalsBy(read, (request) => request.session), tokens),
  };
}

function reasonCountsOf(main: Request[]): Record<string, number> {
  const notDerivable: Record<string, number> = {};
  for (const request of main) if (request.reason !== null) notDerivable[request.reason] = (notDerivable[request.reason] ?? 0) + 1;
  return notDerivable;
}

function rankBy(totals: Map<string, Tally>, whole: number) {
  return [...totals].map(([name, total]) => ({ name, ...total, share: whole === 0 ? 0 : total.tokens / whole })).toSorted((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
}

function totalsBy(requests: Request[], key: RequestKey): Map<string, Tally> {
  const totals: Map<string, Tally> = new Map();
  for (const request of requests) {
    const total = totals.get(key(request)) ?? { requests: 0, tokens: 0 };
    totals.set(key(request), { requests: total.requests + 1, tokens: total.tokens + (request.growth ?? 0) });
  }
  return totals;
}
