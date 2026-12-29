/** How a merged pull request is read from a code host of any contract: what it says of itself (HEY-409), and the readers of one pass over blockers. */
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { Ask, DescriptionRead, PassReader, PassReaders } from "./merged-description.types.ts";

/**
 * The readers of merged pull requests for one pass.
 * @param codeHost the code host the pull requests are read from
 */
export function passReadersOf(codeHost: CodeHost): PassReaders {
  const findings = codeHost.readMergedFindings?.bind(codeHost) ?? null;
  const once = findings && oncePerUrl(findings);
  const own = codeHost.readMergedDescription?.bind(codeHost);
  return { findings: once, description: own === undefined ? once : oncePerUrl(own) };
}

/**
 * The read of a merged pull request's description on `codeHost`: its own, which needs no diff, else the findings read of a host older than contract 5.8, else null for a host that reads no merged pull request. PURE.
 * @param codeHost the code host the pull requests are read from
 */
export function descriptionReadOf(codeHost: CodeHost): DescriptionRead | null {
  return codeHost.readMergedDescription?.bind(codeHost) ?? codeHost.readMergedFindings?.bind(codeHost) ?? null;
}

/** `ask`, asked once for each address. */
function oncePerUrl<T>(ask: PassReader<T>): PassReader<T> {
  const read = new Map<string, Ask<T | null>>();
  return (url) => {
    const asked = read.get(url) ?? answerOf(() => ask(url));
    read.set(url, asked);
    return asked();
  };
}

/** The answer of `ask`, asked once: what it returned, or what it threw, again on each call. */
function answerOf<T>(ask: Ask<T>): Ask<T> {
  const attempt = ask();
  const answer = (async () => {
    try { return { found: await attempt }; } catch (error: unknown) { return { refusal: error }; }
  })();
  return async () => {
    const settled = await answer;
    if ("refusal" in settled) throw settled.refusal;
    return settled.found;
  };
}
