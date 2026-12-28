// @ts-check
/**
 * `node:http` and `node:https`, kept off the network as `fetch` is (`offline-fetch.ts`), since the board's Linear client opens its own connection with them: a test's tracker reads went to api.linear.app, and one
 * waited 9.5 s for an answer (HEY-539).
 */
import { isIP } from "node:net";
import type { LookupFunction } from "node:net";
import type { AnyRequest, Request, RequestParts } from "./offline-request.types.ts";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
/** A name no lookup finds, asked in place of an address, which is otherwise connected to without a lookup. */
const NO_HOST = "offline.invalid";

/**
 * `real` (a module's `request`), with each request for a host but loopback failing its lookup, as on a host with no network. A request that brings its own `lookup` or socket says where it goes, and is let through.
 * @param real the `request` of `node:http` or `node:https`
 */
export function offlineRequest(real: Request): Request {
  const call = real as AnyRequest;
  return ((...arguments_: unknown[]) => {
    const { url, options, rest } = partsOf(arguments_);
    const hostname = options.hostname ?? url?.hostname ?? options.host ?? "localhost";
    if (LOOPBACK.has(hostname) || options.lookup !== undefined || options.socketPath !== undefined) return call(...arguments_);
    const refused = { ...options, lookup: refusing(hostname), ...(isIP(hostname.replaceAll(/^\[|\]$/g, "")) === 0 ? {} : { hostname: NO_HOST, host: NO_HOST }) };
    return call(...(url === undefined ? [refused] : [url, refused]), ...rest);
  }) as Request;
}

/**
 * A call of `request` taken apart: the address, when the call opens with one, the options, and what follows them.
 * @param arguments_ the arguments of the call
 */
function partsOf(arguments_: readonly unknown[]): RequestParts {
  const [first, ...others] = arguments_;
  const url = typeof first === "string" || first instanceof URL ? new URL(first) : undefined;
  const [second, ...after] = url === undefined ? [first, ...others] : others;
  return typeof second === "object" && second !== null ? { url, options: second, rest: after } : { url, options: {}, rest: second === undefined ? after : [second, ...after] };
}

/** A lookup that finds nothing, saying the network is off for `hostname`. */
const refusing = (hostname: string): LookupFunction => (_host, _options, callback) => {
  process.nextTick(callback, Object.assign(new Error(`the network is off in tests: ${hostname}`), { code: "ENOTFOUND" }), []);
};
