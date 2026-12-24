// @ts-check
import { join } from "node:path";
import { pluginConfigDir } from "../../install/terminal.ts";
import { escapeRegExp } from "../../lib/escape-regexp.ts";
import { type Queue, writerStatus } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "../settings/settings.ts";


/** The values a worker terminal's link carries: the workspace, pane and key of the run it opens, as `terminalLink` wrote them into the template. */
export type TerminalValues = Readonly<{ workspace?: string; pane?: string; key?: string }>;

/** What the board holds for a worker terminal's link: `live` while a run's agent is in it, `ended` with the run it was, or `unknown` for none. */
export type TerminalRun = Readonly<{ state: "live" | "unknown" }>
  | Readonly<{ state: "ended"; outcome: "failed" | "finished"; run: string; kind: "ticket" | "writer" | "publish"; reason?: string }>;

/**
 * The workspace and pane a link names, when it names both, else null. PURE.
 * @param values the values a link carries, or null when it carries none
 */
const placeOf = (values: TerminalValues | null): Readonly<{ workspace: string; pane: string }> | null =>
  values?.workspace === undefined || values.pane === undefined ? null : { workspace: values.workspace, pane: values.pane };

/**
 * A run that has ended, with its reason when it has one.
 * @param args the run that ended: how it ended (outcome), its id or a ticket's key (run), which kind of run it was (kind), and why it failed or finished, when it says (reason)
 */
const ended = (args: Readonly<{ outcome: "failed" | "finished"; run: string; kind: "ticket" | "writer" | "publish"; reason: string | undefined }>): TerminalRun =>
  ({ state: "ended", outcome: args.outcome, run: args.run, kind: args.kind, ...(args.reason === undefined ? {} : { reason: args.reason }) });

/**
 * The run that holds the terminal a link names: `live` when a run's agent is in it now (a ticket run, parked or running; a new-ticket run or a publish run
 * while it runs), `ended` with the run it was when that run has ended, and `unknown` for a link no run holds, or one that is not the template's address.
 * A run that holds it now is live, whatever a run that held it before says. A link whose run has ended says so, rather than redirecting to a terminal that is gone, since herdr web ui's page spins there. PURE.
 * @param queue the board's queue of runs
 * @param template the terminal link's address, with {workspace}, {pane} and {key} in it
 * @param link the link a person followed
 */
export function terminalRunOf(queue: Queue, template: string, link: string): TerminalRun {
  const place = placeOf(runOfTerminalLink(template, link));
  if (place === null) return { state: "unknown" };
  const writers = queue.writers ?? [];
  const runningHere = (run: Readonly<{ phase: string; workspace?: string; pane?: string }> | undefined): boolean => run?.phase === "running" && holdsPlace(place, run);
  if (queue.entries.some((entry) => holdsPlace(place, entry)) || [...writers, queue.publish].some(runningHere)) return { state: "live" };
  return endedRunOf(queue, place) ?? { state: "unknown" };
}

function endedRunOf(queue: Queue, place: Readonly<{ workspace: string; pane: string }>): TerminalRun | undefined {
  const writers = queue.writers ?? [];
  const writer = writers.find((run) => run.phase !== "running" && holdsPlace(place, run));
  if (writer !== undefined) return ended({ outcome: writerStatus(writer) === "failed" ? "failed" : "finished", run: writer.id, kind: "writer", reason: writer.failure });
  const entry = queue.entries.find((e) => holdsPlace(place, e.lastTerminal));
  if (entry !== undefined) return ended({ outcome: entry.outcome?.kind === "crashed" ? "failed" : "finished", run: entry.ticket.key, kind: "ticket", reason: entry.outcome && "reason" in entry.outcome ? entry.outcome.reason : undefined });
  if (queue.publish !== undefined && holdsPlace(place, queue.publish.lastTerminal)) return ended({ outcome: queue.publish.failure === undefined ? "finished" : "failed", run: queue.publish.id, kind: "publish", reason: queue.publish.failure });
  return undefined;
}

function holdsPlace(place: Readonly<{ workspace: string; pane: string }>, other: Readonly<{ workspace?: string; pane?: string }> | undefined): boolean {
  return other?.workspace === place.workspace && other?.pane === place.pane;
}

/**
 * The values a link carries when it is `template` with each `{workspace}`, `{pane}` and `{key}` filled in, or null when it is not that address. Each value
 * is read as `terminalLink` encoded it, so one that cannot be decoded is not the address either. PURE.
 * @param template the terminal link's address, with {workspace}, {pane} and {key} in it
 * @param link the link to read against the template
 */
export function runOfTerminalLink(template: string, link: string): TerminalValues | null {
  const parts = template.split(/\{(workspace|pane|key)\}/);
  const literals = parts.filter((_, i) => i % 2 === 0);
  const names = parts.filter((_, i) => i % 2 === 1);
  const matched = new RegExp(`^${literals.map(escapeRegExp).join("([^&#/?]*)")}$`).exec(link);
  if (matched === null) return null;
  return decodedValuesOf(names, matched);
}

function decodedValuesOf(names: string[], matched: RegExpExecArray): TerminalValues | null {
  try {
    return Object.fromEntries(names.map((name, i) => [name, decodeURIComponent(matched[i + 1])]));
  } catch {
    return null;
  }
}

/** A terminal pairing code, or the reason there is none. */
export type TerminalMint = Readonly<{ code: string; note?: undefined }> | Readonly<{ code: null; note: string }>;

export type MintDeps = Readonly<{
  home: string;
  /** The text of a file in the plugin's config directory, or null when it is absent. */
  read: (path: string) => string | null;
  request: typeof fetch;
  /** How long herdr web ui may take to answer before the link goes out plain. */
  timeoutMs: number;
}>;

/** A pairing code is six digits, as herdr web ui's `pair` prints it. Anything else is refused, so the link goes out plain. */
const CODE = /^\d{6}$/;

/**
 * A code for the worker terminal on `port`, this machine's own (`localTerminalPort`). `{ code: null, note }` when there is no such port, which
 * `settings` says is `tickets.terminal` absent or another machine's, or the terminal does not answer, refuses, answers something else, or is too
 * slow. NEVER throws. It makes the call the plugin's own `pair` makes: over loopback with no proxy headers, which herdr web ui takes as this PC. Neither the code nor the token is
 * logged, returned or put in a thrown message, and a failure leaves the link plain, since the mint is an optimisation.
 * @param settings the board's settings, which name the terminal and its session
 * @param port this machine's port for the worker terminal, or null when it has none
 * @param deps the home folder, the file reader, the request function and the time the call may take
 */
export async function mintTerminalCode(settings: TicketSettings, port: number | null, deps: MintDeps): Promise<TerminalMint> {
  if (port === null) return { code: null, note: settings.terminal === null ? "tickets.terminal is not set" : "tickets.terminal is served by another machine" };
  const answer = await pairStartAnswer(port, pairingHeaders(settings, deps), deps);
  if (answer === null) return { code: null, note: `the worker terminal did not answer on 127.0.0.1:${port}` };
  if (!answer.ok) return { code: null, note: `the worker terminal refused a pairing code (${answer.status})` };
  const parsed = await parsedAnswerOf(answer);
  if (parsed === null) return { code: null, note: "the worker terminal answered with something that is not JSON" };
  const body = parsed.body;
  const code = typeof body === "object" && body !== null ? (body as { code?: unknown }).code : undefined;
  return typeof code === "string" && CODE.test(code) ? { code } : { code: null, note: "the worker terminal's answer names no pairing code" };
}

function pairingHeaders(settings: TicketSettings, deps: MintDeps): Record<string, string> {
  const token = pluginToken(pluginConfigDir(deps.home, settings.herdrSession), deps.read);
  const headers: Record<string, string> = { "content-type": "application/json", "x-herdr-machine": "1" };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return headers;
}

async function pairStartAnswer(port: number, headers: Record<string, string>, deps: MintDeps): Promise<Response | null> {
  try {
    const answer = await deps.request(`http://127.0.0.1:${port}/api/devices/pair/start`, { method: "POST", headers, body: "{}", signal: AbortSignal.timeout(deps.timeoutMs) });
    return answer;
  } catch {
    return null;
  }
}

async function parsedAnswerOf(answer: Response): Promise<Readonly<{ body: unknown }> | null> {
  try {
    return { body: await answer.json() };
  } catch {
    return null;
  }
}

/**
 * The bearer token herdr web ui's `pair` reads: `HERDR_WEB_TOKEN` from `env`, then from `.env`, where a later file wins, as the plugin merges them.
 * An empty value means no token. PURE over `read`.
 * @param configDir the plugin's config folder, where its env files are
 * @param read the text of the file at a path, or null when there is none
 */
export function pluginToken(configDir: string, read: (path: string) => string | null): string | null {
  let token: string | undefined;
  for (const name of ["env", ".env"]) {
    token = tokenSetIn(read(join(configDir, name))) ?? token;
  }
  return token === undefined || token === "" ? null : token;
}

function tokenSetIn(text: string | null): string | undefined {
  if (text === null) return undefined;
  let token: string | undefined;
  text.split("\n").forEach((line) => {
    const trimmed = line.trim();
    const eq = trimmed.indexOf("=");
    if (trimmed.length === 0 || trimmed.startsWith("#") || eq <= 0) return;
    if (trimmed.slice(0, eq).trim() === "HERDR_WEB_TOKEN") token = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  });
  return token;
}
