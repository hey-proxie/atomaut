// @ts-check
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * `real`, kept off the network. A refused call throws what `fetch` throws for a dropped network, so the code under test takes its own offline path.
 * Tests must not read the internet: a live call makes a test depend on GitHub's state, so a GitHub incident can change what an unrelated test sees.
 * Loopback and data: URLs go through, and anything else fails as a dropped network does.
 */
export function offlineFetch(real: typeof fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.protocol === "data:" || LOOPBACK.has(url.hostname)) return real(input, init);
    throw new TypeError("fetch failed", { cause: new Error(`the network is off in tests: ${url.origin}${url.pathname}`) });
  }) as typeof fetch;
}
