/** How a merged pull request is read from a code host of any contract: what it says of itself (HEY-409), and the readers of one pass over blockers. */
import type { CodeHost, MergedDescription, MergedFindings } from "../../plugins/contracts/code-host.ts";

/** Reads a merged pull request's description by its web address, or null for "could not ask". */
export type DescriptionRead = (url: string) => Promise<MergedDescription | null>;

/** Reads a merged pull request, at most once in a pass: the answer is kept, a `null` among them, and so is a refusal, which is thrown again to whoever asks next in the pass. */
export type PassReader<T> = (url: string) => Promise<T | null>;

/** A pass's readers of merged pull requests, each null when the code host has none: the findings a planner is given, and the description that says what was declared, which needs no diff. */
export type PassReaders = Readonly<{ findings: PassReader<MergedFindings> | null; description: PassReader<MergedDescription> | null }>;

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
  const read = new Map<string, () => Promise<T | null>>();
  return (url) => {
    if (!read.has(url)) read.set(url, answerOf(() => ask(url)));
    return read.get(url)!();
  };
}

/** The answer of `ask`, asked once: what it returned, or what it threw, again on each call. */
function answerOf<T>(ask: () => Promise<T>): () => Promise<T> {
  const answer = ask().then((found) => ({ found }), (refusal: unknown) => ({ refusal }));
  return async () => {
    const settled = await answer;
    if ("refusal" in settled) throw settled.refusal;
    return settled.found;
  };
}
