// @ts-check
// module: a person's typing into a run's pane (HEY-5) -- a line of text, some keys, or one choice of the dialog it shows, recorded as it is sent
//
// THE ONE WAY THE BOARD TYPES FOR A PERSON. On 2026-12-13 HEY-2's runs sat on Claude Code's "Bypass Permissions mode" dialog, then at an empty prompt, and the person's session could read both with `pane` and act on
// neither but by `stop` and `retry`, which throws the run away. `agent-org mcp`'s `pane_input` comes here through the run's `input` action (`pane-input-route.ts`), which the ticket hook refuses to every run, as it
// does every action of a queued run. `pool-pane-read.ts` stays read only.
//
// A CHOICE IS FOUND ON THE SCREEN, NOT COUNTED BY THE CALLER. The board reads the visible pane with its own dialog reader, finds the one choice the person named, and moves the selector from where it IS to there, so a
// selector someone already moved in the terminal never turns "Yes" into "No". What cannot be told (no dialog, no one match, no selected choice) types nothing.
//
// REDACTED BEFORE IT LEAVES. What was typed, the screen after and the choices a refusal lists carry the instance's leak patterns' replacements, in the answer, the board's log and the run's log alike.
import { herdrReason, herdrRefusal } from "../herdr-agents.ts";
import { readDialogLines } from "../pane-dialog-read.ts";
import { isParked } from "./board-view/pull-status-and-notes.ts";
import type { PaneKey } from "./pane-input-limits.ts";
import { instanceLeakPatterns, redactPane } from "./pane-redact.ts";
import type { PoolContext } from "./pool-context.ts";
import { HERDR_CALL_MS } from "./pool-herdr.ts";
import { noPaneWhy } from "./pool-pane-read.ts";
import { agentTargetAsync, idleCleared, readScreen, sendToAgentAsync } from "./pool-resume.ts";
import { log, runMembers, runPlace, updateEach } from "./pool-state.ts";
import type { Entry, Queue } from "./queue/queue-entries-and-outcomes.ts";
import { logEvent } from "./queue/run-log.ts";

/** How long the board waits after it typed before it reads the pane again: long enough for a dialog to go or an agent to start. */
export const PANE_SETTLE_MS = 2000;

/** What a person types: one line of text, which is submitted; keys; or one choice of the dialog the pane shows, by its words. */
export type PaneInput =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "keys"; keys: readonly PaneKey[] }>
  | Readonly<{ kind: "choice"; choice: string }>;

/** What was typed into a run's pane: the pane, what was sent in words, and the screen after (null when herdr could not read it), both redacted. */
export type PaneTyped = Readonly<{ key: string; pane: string; sent: string; screen: string | null }>;

/** Nothing was typed, or herdr did not take it: `status` is the route's (404 no run, 409 the run or its screen does not allow it, 502 herdr). */
export class PaneInputRefusal extends Error {
  readonly status: 404 | 409 | 502;
  constructor(status: 404 | 409 | 502, message: string) {
    super(message);
    this.status = status;
  }
}

type Clean = (text: string) => string;

/** A run's pane as it is about to be typed into. */
type Target = Readonly<{ key: string; name: string; pane: string }>;

/**
 * Type `input` into the pane of `key`'s run, record it in the board's log and the run's log, and answer what was sent and the screen {@link PANE_SETTLE_MS} later. THROWS {@link PaneInputRefusal} for a ticket with no run,
 * a run that holds no workspace, a choice the screen does not allow, and an input herdr does not take.
 */
export async function typeIntoPane(ctx: PoolContext, key: string, input: PaneInput): Promise<PaneTyped> {
  const entry = runWithPane(ctx, key);
  const patterns = await instanceLeakPatterns();
  const clean: Clean = (text) => redactPane(text, patterns).text;
  const target = await targetOf(ctx, entry, clean);
  const sent = clean(await send(ctx, target, input, clean));
  record(ctx, entry, { pane: target.pane, sent, answersIdle: input.kind !== "keys" });
  await ctx.wait(PANE_SETTLE_MS);
  const screen = await readScreen(ctx, target);
  return { key, pane: target.pane, sent, screen: screen === null ? null : clean(screen) };
}

/** The entry of `key`'s run, which holds a workspace: running, or parked. */
function runWithPane(ctx: PoolContext, key: string): Entry {
  const entry = ctx.store.get().entries.find((each) => each.ticket.key === key);
  if (entry === undefined) throw new PaneInputRefusal(404, `${key} has no run on the board`);
  if (entry.workspace === undefined || !(entry.phase === "running" || isParked(entry))) throw new PaneInputRefusal(409, noPaneWhy(key, entry.phase, "to type into"));
  return entry;
}

/** Where the run of `entry` is typed into. */
async function targetOf(ctx: PoolContext, entry: Entry, clean: Clean): Promise<Target> {
  const { key } = entry.ticket;
  const place = runPlace(ctx, entry);
  try {
    return { key, name: place.name, pane: await agentTargetAsync(ctx, place) };
  } catch (err) {
    throw new PaneInputRefusal(502, clean(`herdr could not reach ${key}'s pane: ${herdrReason(err)}`));
  }
}

/** Send `input` to `target`, and say what was sent. */
async function send(ctx: PoolContext, target: Target, input: PaneInput, clean: Clean): Promise<string> {
  if (input.kind === "text") return sendText(ctx, target, input.text, clean);
  if (input.kind === "keys") {
    await sendKeys(ctx, target, input.keys, clean);
    return `keys ${input.keys.join(" ")}`;
  }
  const { choice, keys } = await choiceKeys(ctx, target, input.choice, clean);
  await sendKeys(ctx, target, keys, clean);
  return `choice "${choice}" (keys ${keys.join(" ")})`;
}

/** Type `text` and submit it. herdr refuses a prompt to an agent on a dialog, so that refusal says what answers one. */
async function sendText(ctx: PoolContext, target: Target, text: string, clean: Clean): Promise<string> {
  const refused = await sendToAgentAsync(ctx, target, text);
  if (refused === null) return `text "${text}"`;
  const onDialog = refused.includes("agent_blocked") ? "; it is on a dialog, which choice or keys answer" : "";
  throw new PaneInputRefusal(502, clean(`herdr did not take the text for ${target.key}'s pane: ${refused}${onDialog}`));
}

async function sendKeys(ctx: PoolContext, target: Target, keys: readonly PaneKey[], clean: Clean): Promise<void> {
  try {
    await ctx.herdrCall(["--session", ctx.settings.herdrSession, "agent", "send-keys", target.pane, ...keys], HERDR_CALL_MS);
  } catch (err) {
    throw new PaneInputRefusal(502, clean(`herdr did not take the keys for ${target.key}'s pane: ${herdrRefusal(err)}`));
  }
}

/** The choice of the dialog on `target`'s screen that `wanted` names, in the screen's words, and the keys that pick it. */
async function choiceKeys(ctx: PoolContext, target: Target, wanted: string, clean: Clean): Promise<Readonly<{ choice: string; keys: PaneKey[] }>> {
  const screen = await readScreen(ctx, target);
  if (screen === null) throw new PaneInputRefusal(502, `herdr could not read ${target.key}'s pane, so no choice was made`);
  const found = pickChoice(screen, wanted);
  if ("refusal" in found) throw new PaneInputRefusal(409, clean(`${target.key}'s pane ${found.refusal}`));
  return found;
}

/** Words as a choice is compared: case ignored, runs of space as one. PURE. */
const comparable = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();

/** The indices of the choices `wanted` names: those that are `wanted`, else those that contain it, so "Yes" still names one beside "Yes, and don't ask again". PURE. */
function matching(choices: readonly string[], wanted: string): number[] {
  const asked = comparable(wanted);
  const where = (names: (choice: string) => boolean): number[] => choices.flatMap((choice, at) => (names(comparable(choice)) ? [at] : []));
  const exact = where((choice) => choice === asked);
  return exact.length > 0 ? exact : where((choice) => choice.includes(asked));
}

const quoted = (choices: readonly string[]): string => choices.map((choice) => `"${choice}"`).join(", ");

/** The one choice of the dialog `screen` shows that `wanted` names, and the keys that move the selector to it and press it; or why there is none. PURE. */
export function pickChoice(screen: string, wanted: string): Readonly<{ choice: string; keys: PaneKey[] }> | Readonly<{ refusal: string }> {
  const read = readDialogLines(screen);
  if (read === null) return { refusal: "shows no dialog to choose from: read it with pane, and send text or keys" };
  const { choices } = read.dialog;
  const found = matching(choices, wanted);
  if (found.length !== 1) return { refusal: `has ${found.length === 0 ? "no choice" : `${found.length} choices`} matching "${wanted}": its dialog's choices are ${quoted(choices)}` };
  if (read.selected === null) return { refusal: `shows no selected choice, so the board cannot tell where to move from: send keys. Its dialog's choices are ${quoted(choices)}` };
  const moves = found[0] - read.selected;
  return { choice: choices[found[0]], keys: [...Array<PaneKey>(Math.abs(moves)).fill(moves > 0 ? "down" : "up"), "enter"] };
}

/**
 * Record what was typed, on every ticket of the run: a board log line `board_log` reads as `operator`, and a `pane-input` event in the run's log. A text or a choice answers an agent idle at its prompt, so its idle clock is
 * cleared and the idle watch does not also send its resume prompt.
 */
function record(ctx: PoolContext, entry: Entry, { pane, sent, answersIdle }: Readonly<{ pane: string; sent: string; answersIdle: boolean }>): void {
  const { key } = entry.ticket;
  log(`operator: ${key} pane ${pane}: typed ${sent}`);
  // The run is read again: herdr was asked without holding the loop, and it may have ended meanwhile.
  const held = ctx.store.get().entries.find((each) => each.ticket.key === key);
  const at = ctx.now();
  const noted = (queue: Queue, member: string): Queue => logEvent(answersIdle ? idleCleared(queue, member) : queue, member, at, { kind: "pane-input", by: "person", sent });
  updateEach(ctx, held === undefined ? [entry] : runMembers(ctx, held), noted);
}
