/**
 * The worker link's checks on the way to a worker's terminal: whether a link is the connection's own terminal address, whether an instance's answer is a run that has ended, and the run a link belongs to.
 */
import type { Connections } from "../remote-access/connections.ts";
import { proxy } from "../remote-access/remote-proxy.ts";
import type { Forward } from "../remote-access/remote-proxy.types.ts";
import type { TerminalRun } from "../remote-access/terminal-pair.types.ts";
import type { EndedRun } from "./index.types.ts";

/** The lookup of a worker link's run: the connections, the transport, and the connection and link it is for. */
export type TerminalLookup = Readonly<{ connections: Connections; forward: Forward | undefined; name: string; link: string }>;

/**
 * `link` as the redirect may send it, normalised, or null: it must be a web address on `template`'s origin and path, with the same query names,
 * and each literal value of the template as it is. Its `{workspace}`, `{pane}` and `{key}` values are the run's own, and only need a value.
 * PURE, so the one check that keeps the redirect from carrying a code elsewhere is tested on its own.
 * @param link the worker link as the page sent it
 * @param template the connection's terminal address, as its instance reports it
 */
export function sameTerminal(link: string, template: string): string | null {
  const urls = parsedUrls(link, template);
  if (urls === null) return null;
  const [given, expected] = urls;
  return sameLinkShape(given, expected) ? given.href : null;
}

/**
 * The two addresses parsed, or null when either is not an address. The link is parsed first, as it always was.
 * @param link the worker link as the page sent it
 * @param template the connection's terminal address
 */
function parsedUrls(link: string, template: string): [URL, URL] | null {
  try {
    return [new URL(link), new URL(template)];
  } catch {
    return null;
  }
}

/**
 * Whether `given` is `expected` as far as the redirect may carry it: a web origin and path that are the same, the same query names, and each literal value as it is.
 * @param given the worker link, parsed
 * @param expected the terminal address, parsed
 */
function sameLinkShape(given: URL, expected: URL): boolean {
  if (given.protocol !== "http:" && given.protocol !== "https:") return false;
  if (given.origin !== expected.origin || given.pathname !== expected.pathname) return false;
  const names = (url: URL) => [...new Set(url.searchParams.keys())].sort().join(" ");
  if (names(given) !== names(expected)) return false;
  for (const [name, value] of expected.searchParams) {
    const placeholder = /\{[a-z]+\}/.test(value);
    if (placeholder ? given.searchParams.get(name) === "" : given.searchParams.get(name) !== value) return false;
  }
  return true;
}

/**
 * The run that holds a worker link's terminal, as its instance knows it (A11-129). A lookup that fails, or answers anything but an ended run, is `live`:
 * a failed lookup must never block a good link, so the redirect goes out as it always has.
 * @param route the lookup: the connections, the transport, and the connection and link it is for
 */
export async function terminalRunAt(route: TerminalLookup): Promise<TerminalRun> {
  try {
    const [status, answer] = await proxy(route.connections, route.name, { request: { method: "POST", path: "/api/terminal-run", body: JSON.stringify({ link: route.link }) }, forward: route.forward });
    return status === 200 && isEnded(answer) ? answer : { state: "live" };
  } catch {
    return { state: "live" };
  }
}

/**
 * Whether an instance's answer is a run that has ended: the one answer a worker link does not redirect past. PURE.
 * @param answer what the instance answered
 */
export function isEnded(answer: unknown): answer is EndedRun {
  if (typeof answer !== "object" || answer === null) return false;
  const { state, outcome, run } = answer as Record<string, unknown>;
  return state === "ended" && (outcome === "failed" || outcome === "finished") && typeof run === "string";
}
