// @ts-check
import { join } from "node:path";
import { pluginConfigDirectory } from "../../install/terminal.ts";
import { escapeRegExp } from "../../lib/text/escape-regexp.ts";
import { type Queue, writerStatus } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { CodeAnswer, EndedRun, FileReader, Located, MintDependencies, ParsedAnswer, Place, RunningAt, TerminalMint, TerminalRun, TerminalValues } from "./terminal-pair.types.ts";
/**
 * The workspace and pane a link names, when it names both, else null. PURE.
 * @param values the values a link carries, or null when it carries none
 */
const placeOf = (values: TerminalValues | null): Place | null =>
  values?.workspace === undefined || values.pane === undefined ? null : { workspace: values.workspace, pane: values.pane };

/**
 * A run that has ended, with its reason when it has one.
 * @param arguments_ the run that ended: how it ended (outcome), its id or a ticket's key (run), which kind of run it was (kind), and why it failed or finished, when it says (reason)
 */
const ended = (arguments_: EndedRun): TerminalRun =>
  ({ state: "ended", outcome: arguments_.outcome, run: arguments_.run, kind: arguments_.kind, ...(arguments_.reason === undefined ? {} : { reason: arguments_.reason }) });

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
  const isRunningHere = (run: RunningAt | undefined): boolean => run?.phase === "running" && hasPlace(place, run);
  if (queue.entries.some((entry) => hasPlace(place, entry)) || [...writers, queue.publish].some(isRunningHere)) return { state: "live" };
  return endedRunOf(queue, place) ?? { state: "unknown" };
}

function endedRunOf(queue: Queue, place: Place): TerminalRun | undefined {
  const writers = queue.writers ?? [];
  const writer = writers.find((run) => run.phase !== "running" && hasPlace(place, run));
  if (writer !== undefined) return ended({ outcome: writerStatus(writer) === "failed" ? "failed" : "finished", run: writer.id, kind: "writer", reason: writer.failure });
  const entry = queue.entries.find((candidate) => hasPlace(place, candidate.lastTerminal));
  if (entry !== undefined) return ended({ outcome: entry.outcome?.kind === "crashed" ? "failed" : "finished", run: entry.ticket.key, kind: "ticket", reason: entry.outcome && "reason" in entry.outcome ? entry.outcome.reason : undefined });
  if (queue.publish !== undefined && hasPlace(place, queue.publish.lastTerminal)) return ended({ outcome: queue.publish.failure === undefined ? "finished" : "failed", run: queue.publish.id, kind: "publish", reason: queue.publish.failure });
  return undefined;
}

function hasPlace(place: Place, other: Located | undefined): boolean {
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

/** A pairing code is six digits, as herdr web ui's `pair` prints it. Anything else is refused, so the link goes out plain. */
const CODE = /^\d{6}$/;

/**
 * A code for the worker terminal on `port`, this machine's own (`localTerminalPort`). `{ code: null, note }` when there is no such port, which
 * `settings` says is `tickets.terminal` absent or another machine's, or the terminal does not answer, refuses, answers something else, or is too
 * slow. NEVER throws. It makes the call the plugin's own `pair` makes: over loopback with no proxy headers, which herdr web ui takes as this PC. Neither the code nor the token is
 * logged, returned or put in a thrown message, and a failure leaves the link plain, since the mint is an optimisation.
 * @param settings the board's settings, which name the terminal and its session
 * @param port this machine's port for the worker terminal, or null when it has none
 * @param dependencies the home folder, the file reader, the request function and the time the call may take
 */
export async function mintTerminalCode(settings: TicketSettings, port: number | null, dependencies: MintDependencies): Promise<TerminalMint> {
  if (port === null) return { code: null, note: settings.terminal === null ? "tickets.terminal is not set" : "tickets.terminal is served by another machine" };
  const answer = await pairStartAnswer(port, pairingHeaders(settings, dependencies), dependencies);
  if (answer === null) return { code: null, note: `the worker terminal did not answer on 127.0.0.1:${port}` };
  if (!answer.ok) return { code: null, note: `the worker terminal refused a pairing code (${answer.status})` };
  const parsed = await parsedAnswerOf(answer);
  if (parsed === null) return { code: null, note: "the worker terminal answered with something that is not JSON" };
  const body = parsed.body;
  const code = typeof body === "object" && body !== null ? (body as CodeAnswer).code : undefined;
  return typeof code === "string" && CODE.test(code) ? { code } : { code: null, note: "the worker terminal's answer names no pairing code" };
}

function pairingHeaders(settings: TicketSettings, dependencies: MintDependencies): Record<string, string> {
  const token = pluginToken(pluginConfigDirectory(dependencies.home, settings.herdrSession), dependencies.read);
  const headers: Record<string, string> = { "content-type": "application/json", "x-herdr-machine": "1" };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return headers;
}

async function pairStartAnswer(port: number, headers: Record<string, string>, dependencies: MintDependencies): Promise<Response | null> {
  try {
    const answer = await dependencies.request(`http://127.0.0.1:${port}/api/devices/pair/start`, { method: "POST", headers, body: "{}", signal: AbortSignal.timeout(dependencies.timeoutMs) });
    return answer;
  } catch {
    return null;
  }
}

async function parsedAnswerOf(answer: Response): Promise<ParsedAnswer | null> {
  try {
    return { body: await answer.json() };
  } catch {
    return null;
  }
}

/**
 * The bearer token herdr web ui's `pair` reads: `HERDR_WEB_TOKEN` from `env`, then from `.env`, where a later file wins, as the plugin merges them.
 * An empty value means no token. PURE over `read`.
 * @param configDirectory the plugin's config folder, where its env files are
 * @param read the text of the file at a path, or null when there is none
 */
export function pluginToken(configDirectory: string, read: FileReader): string | null {
  let token: string | undefined;
  for (const name of ["env", ".env"]) {
    token = tokenSetIn(read(join(configDirectory, name))) ?? token;
  }
  return token === undefined || token === "" ? null : token;
}

function tokenSetIn(text: string | null): string | undefined {
  if (text === null) return undefined;
  let token: string | undefined;
  for (const line of text.split("\n")) {
    const assigned = tokenOfLine(line);
    if (assigned !== undefined) token = assigned;
  }
  return token;
}

/**
 * The token a line of an env file sets, or undefined when the line sets none.
 * @param line one line of the env file
 */
function tokenOfLine(line: string): string | undefined {
  const trimmed = line.trim();
  const eq = trimmed.indexOf("=");
  if (trimmed.length === 0 || trimmed.startsWith("#") || eq <= 0) return undefined;
  if (trimmed.slice(0, eq).trim() !== "HERDR_WEB_TOKEN") return undefined;
  return trimmed.slice(eq + 1).trim().replaceAll(/^["']|["']$/g, "");
}
