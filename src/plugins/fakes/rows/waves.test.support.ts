import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { AskingCall, RunRequestOperation } from "./waves.types.ts";

/**
 * The name a stand-in call is made under: `fake:<operation>` then its details.
 *
 * @param operation the operation the call is for
 * @param details what the call is about; null and undefined are dropped
 */
export const standIn = (operation: string, ...details: (string | number | null | undefined)[]): string[] => [`fake:${operation}`, ...details.filter((d) => d !== undefined && d !== null).map(String)];

/**
 * `host`, with each operation in `asking` making the call `asking[operation](request)` names through the request's `run`, aimed as the caller aimed it, before it answers.
 * The work gate's wave policy sees only the calls a reader makes through `run`, so the calls named here are made there first.
 *
 * @param host the fake code host whose operations are wrapped
 * @param asking the call each operation makes through `run`, by operation name
 * @returns the same host, so a test writes `substituteCodeHost(askingRunFirst(createFakeCodeHost(), {...}))`
 */
export function askingRunFirst<H extends CodeHost>(host: H, asking: Record<string, AskingCall>): H {
  const rows = host.rows as unknown as Record<string, RunRequestOperation>;
  for (const [operation, call] of Object.entries(asking)) {
    const answer = rows[operation].bind(host.rows);
    rows[operation] = (request) => {
      request.run(call(request));
      return answer(request);
    };
  }
  return host;
}
