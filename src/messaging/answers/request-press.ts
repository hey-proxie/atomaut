/**
 * A press or a reply on a request's own message: the row is read fresh, and the answer is carried onto it, or the press is told why it writes nothing.
 */

import type { Answered, CarryPress, GatedPress, GatedReading, OptionChoice, PressDependencies, PressTarget, RowComment, RowFacts, RowRef } from "../answers.types.ts";
import { parseButtonData } from "../inbound/button-data.ts";
import { NEEDS_CHAIRMAN } from "../sources/requests.ts";
import { latestBrief } from "../sources/requests/latest-brief.ts";
import { parseChairmanOptions } from "../sources/requests/options-block.ts";
import { parseRequestKey } from "../sources/requests/request-key.ts";
import { readWalk } from "../sources/requests/steps.ts";
import { reply } from "./answer-reply.ts";
import { carryOut,STEPS } from "./answer-writes.ts";
import { ACTION_LABELS, RESOLVING, SIDE_ACTIONS } from "./keyboards.ts";
import { progressOn } from "./press-target.ts";
import { sideAction } from "./side-actions.ts";
import { walkPress } from "./walk-press.ts";

export async function pressOn(dependencies: PressDependencies, { accepted, isButton, lines, ref, sent }: PressTarget): Promise<Answered> {
  const request = sent.key;
  const progress = progressOn(lines, request, ref);
  const parsed = parseRequestKey(request) as RowRef;
  const name = `${parsed.repo}#${parsed.number}`;
  const gated = await gatedRead(dependencies, { accepted, request, progress, parsed, name, ref, lines, sent });
  if ("action" in gated) return gated;
  return pressAndCarry(dependencies, { accepted, isButton, started: gated.started, progress, current: gated.current, request, ref, name, parsed, lines, sent });
}

/**
 * The row as it is NOW, read fresh, unless the press is answered already or the row is no longer asking. A started answer is finished whether or not the label is
 * still there: the label is what its second step removed.
 * @param dependencies the presses' shared dependencies
 * @param press the press, its request and the row it names
 */
async function gatedRead(dependencies: PressDependencies, press: GatedPress): Promise<Answered | GatedReading> {
  const { accepted, request, progress, parsed, name, ref, lines, sent } = press;
  if (progress.done.size === STEPS.length) return reply({ accepted, reason: "already-answered", request, text: `${name} was already answered${progress.option ? ` (${progress.option})` : ""}. Nothing was written.`, clearKeyboard: ref });
  const current = await dependencies.github.readRow(parsed);
  if (progress.done.size === 0 && !current.labels.includes(NEEDS_CHAIRMAN)) return reply({ accepted, reason: "no-longer-asking", request, text: stateText(name, current), clearKeyboard: ref });
  const { walk } = readWalk(latestBrief(current.comments)?.body ?? "");
  if (walk !== null) return walkPress(dependencies, { accepted, request, ref, name, lines, sent, walk, row: parsed, done: progress.done });
  return { current, started: progress.done.size > 0 };
}

async function pressAndCarry(dependencies: PressDependencies, { accepted, isButton, started, progress, current, request, ref, name, parsed, lines, sent }: CarryPress): Promise<Answered> {
  const press = accepted.kind === "button" ? parseButtonData(accepted.data) : null;
  if (!started && press?.kind === "action" && SIDE_ACTIONS.has(press.name)) return sideAction(dependencies, { accepted, request, ref, name, lines, sent }, press.name);
  const option = started ? recordedOption(progress.option) : (isButton ? optionFor(press, current.comments) : null);
  if (!started && isButton && option === null) return reply({ accepted, reason: "option-not-offered", request, text: `${name} does not offer that option any more. Nothing was written.` });
  const failed = await carryOut(dependencies, { row: parsed, request, ref, done: progress.done, option, text: accepted.kind === "button" ? "" : accepted.text });
  return reply(failed === null ? { accepted, reason: "answered", request, text: `Recorded on ${name}: ceo has it.`, clearKeyboard: ref } : { accepted, reason: "write-failed", request, text: `Could not finish writing to ${name} (at ${failed}). Do it again to retry; nothing is written twice.` });
}

/**
 * The row as it is NOW: the answer to "what is asking" is read, never remembered.
 * @param name the row's name, `repo#number`
 * @param read the row as GitHub gives it now
 */
function stateText(name: string, read: RowFacts) {
  const labels = read.labels.length === 0 ? "no labels" : read.labels.join(", ");
  return `${name} is not asking you anything now (${read.state.toLowerCase()}; ${labels}). Nothing was written.`;
}

/**
 * The option a press resolves the request with: an option the brief offers NOW, or `approve` / `done`, which are answers in their own words. Null for a press
 * that resolves nothing (data outside the vocabulary, or a word that is not an answer).
 * @param press the parsed button data
 * @param comments the row's comments
 */
function optionFor(press: ReturnType<typeof parseButtonData> | null, comments: RowComment[]): OptionChoice | null {
  if (press === null || press.kind === "unknown") return null;
  if (press.kind === "option") return offeredOption(comments, press.id);
  return RESOLVING.has(press.name) ? { id: press.name, label: ACTION_LABELS[press.name] } : null;
}

/**
 * The option the brief offers NOW.
 * @param comments the row's comments
 * @param id the option's id
 */
function offeredOption(comments: RowComment[], id: string): OptionChoice | null {
  const brief = latestBrief(comments);
  return brief === null ? null : parseChairmanOptions(brief.body).options.find((option) => option.id === id) ?? null;
}

/**
 * The option the started answer was made with; its comment is already written, so the label is not needed.
 * @param option the option id the first step recorded, or null
 */
function recordedOption(option: string | null): OptionChoice | null {
  return option === null ? null : { id: option, label: "" };
}
