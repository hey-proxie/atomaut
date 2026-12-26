// @ts-check
import { DEFAULT_PANE_LINES, MAX_PANE_LINES } from "./pane-lines.ts";
import { instanceLeakPatterns, panePrompt, redactPane } from "./pane-redact.ts";
import { PaneReadFailure } from "./pool-pane-read.ts";
import type { PaneRouteDependencies, PaneRead, Answer } from "./pane-route.types.ts";
import type { ErrorBody, PaneAsk, PaneRecord, WithPane, PaneRequest } from "./pane-route.types.ts";

const refuse = (status: number, error: string): Answer => [status, { error }];

const KEY = /^[A-Za-z0-9_-]+$/;

/**
 * `GET /api/pane`: the last lines of a run's terminal, redacted, with the prompt it shows. Undefined for any other request. This route is read only: it types nothing, and the unredacted
 * text never leaves the board. The ticket hook refuses this path to every run (`BOARD_HOST_ROUTE_REFUSAL`).
 * @param dependencies the board's clock and, when its pool reads panes, the pane read
 * @param request the request, whose body this route does not read
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.query the request's query string, with the run's key and line count
 */
export async function paneRoute(dependencies: PaneRouteDependencies, { method, path, query }: Readonly<PaneRequest>): Promise<Answer | undefined> {
  if (method !== "GET" || path !== "/api/pane") return undefined;
  const asked = paneAskOf(query);
  if ("error" in asked) return refuse(400, asked.error);
  if (!hasPane(dependencies)) return refuse(501, "this board's pool reads no pane");
  return paneAnswerOf(dependencies, asked);
}

function hasPane(dependencies: PaneRouteDependencies): dependencies is PaneRouteDependencies & WithPane {
  return dependencies.pane !== undefined;
}

async function paneAnswerOf(dependencies: PaneRouteDependencies & WithPane, asked: Readonly<PaneAsk>): Promise<Answer> {
  try {
    const tail = await dependencies.pane(asked.key, asked.lines);
    return tail === null ? refuse(404, `${asked.key} has no run on the board`) : [200, paneRecord({ tail, lines: asked.lines, readAt: dependencies.now(), patterns: await instanceLeakPatterns() })];
  } catch (error) {
    if (error instanceof PaneReadFailure) return refuse(502, error.message);
    throw error;
  }
}

/**
 * What a pane read answers, with the text and the prompt it shows redacted by `patterns`. The text's ANSI escapes are stripped by the pool's read before this (`pool-pane-read.ts`), and
 * the prompt is read from the text before redaction, with its fields redacted the same way. PURE.
 * @param read the place of the run and the pane's text (null text when it has no pane), the number of lines asked for, the time the pane was read, and the instance's leak patterns, which the text is redacted by
 */
function paneRecord(read: Readonly<PaneRecord>): PaneRead {
  const { tail, lines, readAt, patterns } = read;
  const { text, ...place } = tail;
  if (text === null) return { ...place, lines, text: null, redactions: [], prompt: null, readAt };
  const redacted = redactPane(text, patterns);
  return { ...place, lines, text: redacted.text, redactions: redacted.redactions, prompt: panePrompt(text, patterns), readAt };
}

/** The key and line count `query` names, or why it names none. PURE. */
export function paneAskOf(query: URLSearchParams): Readonly<PaneAsk> | Readonly<ErrorBody> {
  const key = query.get("key") ?? "";
  if (!KEY.test(key)) return { error: "key must be a ticket's key, such as A11-479: letters, digits, - and _ only" };
  const lines = query.get("lines");
  if (lines === null) return { key, lines: DEFAULT_PANE_LINES };
  const count = Number(lines);
  if (!/^\d+$/.test(lines) || count < 1 || count > MAX_PANE_LINES) return { error: `lines must be a whole number from 1 to ${MAX_PANE_LINES}; ${DEFAULT_PANE_LINES} when not given` };
  return { key, lines: count };
}
