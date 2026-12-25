/**
 * Preload for loop-load's throwaway instance: nothing in it reaches the internet, and what would is refused at once with a 401.
 */
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { offlineFetch } from "../src/test-host/offline-fetch.ts";
import type { HostFields, HostTarget, RequestHolder, ResponseHandler } from "./loop-load-fetch.types.ts";

/**
 * The answer to every request that would leave the machine. A refusal is also the right answer for the retry: the tracker tries a dropped connection three times, waiting 200, 800 and 2 000 ms, and a refusal it never tries again.
 */
const REFUSAL = JSON.stringify({ errors: [{ message: "loop-load: the network is off" }] });

/** A server on a port of its own that answers every request with a 401. It does not keep the process alive, and is listening before anything else runs. */
const refusing = http.createServer((_request, response) => { response.writeHead(401, { "content-type": "application/json" }).end(REFUSAL); }).unref();
await new Promise<void>((listening) => { refusing.listen(0, "127.0.0.1", listening); });
const refusalPort = (refusing.address() as AddressInfo).port;

const offline = offlineFetch(globalThis.fetch);
// eslint-disable-next-line unicorn/no-global-object-property-assignment -- this preload exists to replace the global fetch of the process it is loaded into
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  try {
    return await offline(input, init);
  } catch {
    return new Response(REFUSAL, { status: 401, headers: { "content-type": "application/json" } });
  }
}) as typeof fetch;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/**
 * A request made to refuse: for any host but loopback it is made to the stand-in server instead, whatever form the caller gave the address in.
 * The board's Linear client opens its own connection with `node:https`, which the suite's offline `fetch` never sees: each tracker read went to api.linear.app at 300 ms a round trip, over the 200 ms bound, so `node:https` is patched here too.
 * @param real the `request` function a loopback host still goes through
 */
function refusingRequest(real: typeof http.request): typeof http.request {
  return ((...arguments_: Parameters<typeof http.request>) => {
    const target = hostOf(arguments_[0]);
    if (target === null || LOOPBACK.has(target.hostname)) return real(...arguments_);
    const options = arguments_.find((argument): argument is http.RequestOptions => typeof argument === "object" && !(argument instanceof URL) && argument !== null);
    const onResponse = arguments_.find((argument): argument is ResponseHandler => typeof argument === "function");
    return http.request({ ...options, protocol: "http:", hostname: "127.0.0.1", host: undefined, port: refusalPort, path: target.path, agent: false }, ...(onResponse === undefined ? [] : [onResponse]));
  }) as typeof http.request;
}

/**
 * The host a request is for, from the URL, the address or the options it was made with, or null when none is named.
 * @param first the first argument of the request: a URL, a string, or options
 */
function hostOf(first: unknown): HostTarget | null {
  if (typeof first === "string" || first instanceof URL) {
    const url = first instanceof URL ? first : new URL(first);
    return { hostname: url.hostname, path: `${url.pathname}${url.search}` };
  }
  const options = first as HostFields | null;
  const hostname = options?.hostname ?? options?.host;
  return typeof hostname === "string" ? { hostname, path: options?.path ?? "/" } : null;
}

const [realHttp, realHttps] = [http.request, https.request];
(http as RequestHolder).request = refusingRequest(realHttp);
(https as RequestHolder).request = refusingRequest(realHttps as typeof http.request);
syncBuiltinESMExports();
