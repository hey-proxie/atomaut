// @ts-check
/**
 * The status URL comes from its leaf module, never the gate's cause module, because this file is preloaded into every Node process a test starts and that module imports half the tool.
 */
import { GITHUB_STATUS_URL } from "../work-gate/github-status-url.ts";

/** GitHub's status page on a quiet day: the three components the gate reads, operational, and no incident. */
export const CALM_GITHUB_STATUS = Object.freeze({
  components: ["Actions", "API Requests", "Git Operations"].map((name) => ({ name, status: "operational" })),
  incidents: [],
});

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * `real`, kept off the network. A refused call throws what `fetch` throws for a dropped network, so the code under test takes its own offline path.
 * Tests must not read the internet: a live call makes a test depend on GitHub's state, so a GitHub incident can change what an unrelated test sees.
 * Loopback and data: URLs go through, GitHub's status page answers that all is well, and anything else fails as a dropped network does.
 */
export function offlineFetch(real: typeof fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.protocol === "data:" || LOOPBACK.has(url.hostname)) return real(input, init);
    if (url.href === GITHUB_STATUS_URL) {
      return new Response(JSON.stringify(CALM_GITHUB_STATUS), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new TypeError("fetch failed", { cause: new Error(`the network is off in tests: ${url.origin}${url.pathname}`) });
  }) as typeof fetch;
}
