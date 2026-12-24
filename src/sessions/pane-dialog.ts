/**
 * pane-dialog-read.ts must keep importing nothing, so that ticket mode can use it.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { herdrAgentName } from "../agents/herdr-agents.ts";
import { dirname } from "node:path";
import { TOOL_DRIFT_KIND } from "../agents/agent-tool-update.ts";
import { DEFAULT_ANSWERER, isLimitMenu, isWorkerSession } from "../agents/worker-state.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { type Dialog, readDialog } from "./pane-dialog-read.ts";

export { type Dialog, readDialog };

/** Which dialog each session was last raised for, by label. Beside the blocked-told memory in the state directory. */
export const PANE_DIALOG_RAISED_FILE = "pane-dialog-raised.json";

export type Memory = Record<string, string>;

/**
 * The memory, or `{}` for a file that is absent or unreadable: an unread memory is "raised nothing", and a repeat order is a nuisance where a lost one is the stall this ends.
 *
 * @param path the memory file
 * @param read reads the file's text, from disk by default
 */
export function readRaised(path: string, read: (path: string) => string = (file) => readFileSync(file, "utf8")): Memory {
  try {
    return memoryOf(JSON.parse(read(path)));
  } catch {
    return {};
  }
}

function memoryOf(parsedFile: unknown): Memory {
  if (parsedFile === null || typeof parsedFile !== "object" || Array.isArray(parsedFile)) return {};
  return Object.fromEntries(Object.entries(parsedFile).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/**
 * Written only when it changed, by rename, so a tick killed mid-write leaves the old memory and not half of a new one.
 *
 * @param path the memory file
 * @param before the memory as the last tick left it
 * @param after the memory this tick computed
 */
export function writeRaised(path: string, before: Memory, after: Memory): void {
  if (JSON.stringify(Object.entries(before).sort()) === JSON.stringify(Object.entries(after).sort())) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(after)}\n`);
  renameSync(`${path}.tmp`, path);
}

export type Raising = {
  /** the memory to keep */
  raised: Memory;
  /** sessions an order was accepted for this tick */
  sent: { label: string; owner: string; dialog: Dialog }[];
  /** sessions whose dialog the order could not be accepted for: not remembered, so the next tick tries again */
  refused: string[];
  /** sessions whose pane could not be read: their memory is kept as it was */
  unread: string[];
};

/**
 * Decides one order per dialog from the panes and the memory. A pane that could not be read keeps what was known, since no reading is not a reading of absence.
 * The usage-limit menu is read as showing no dialog: the dated account wait owns that screen, and an order here would offer "switch to usage credits" to a manager on every seat of the account (agent-org#1481).
 * A session whose pane reads with no dialog is forgotten, so the same dialog meeting it later is a new incident. The order may throw, and a throw counts as a refusal.
 *
 * @param options the sessions and the seams the decision reads and writes through
 * @param options.roster the sessions to read, by label
 * @param options.read returns a session's pane text, or null when it cannot be read
 * @param options.memory the dialog text each session was last raised for
 * @param options.order sends the owner's order and returns whether it was accepted
 * @param options.report says a line when an order could not be sent
 */
export function raisePaneDialogs({ roster, read, memory, order, report = () => {} }: {
  roster: readonly { label: string }[]; read: (label: string) => string | null; memory: Memory;
  order: (owner: string, text: string) => boolean; report?: (line: string) => void;
}): Raising {
  const raising: Raising = { raised: {}, sent: [], refused: [], unread: [] };
  for (const { label } of roster) {
    recordNote(raising, label, noteRosterLabel({ label, read, memory, order, report }));
  }
  return raising;
}

type RaisingNote = { unread?: boolean; raised?: string; sent?: { label: string; owner: string; dialog: Dialog; }; refused?: boolean; };

function recordNote(raising: Raising, label: string, note: RaisingNote): void {
  const { raised } = raising;
  if (note.unread === true) raising.unread.push(label);
  if (note.raised !== undefined) raised[label] = note.raised;
  if (note.sent !== undefined) raising.sent.push(note.sent);
  if (note.refused === true) raising.refused.push(label);
}

function noteRosterLabel({ label, read, memory, order, report }: { label: string; read: (label: string) => string | null; memory: Memory; order: (owner: string, text: string) => boolean; report: (line: string) => void; }): RaisingNote {
  const pane = read(label);
  if (pane === null) return label in memory ? { unread: true, raised: memory[label] } : { unread: true };
  const dialog = isLimitMenu(pane) ? null : readDialog(pane);
  if (dialog === null) return {};
  const signature = dialogSignature(dialog);
  if (memory[label] === signature) return { raised: signature };
  const owner = dialogOwner(label);
  if (orderSent({ label, owner, dialog, order, report })) return { raised: signature, sent: { label, owner, dialog } };
  return label in memory ? { refused: true, raised: memory[label] } : { refused: true };
}

function orderSent({ label, owner, dialog, order, report }: { label: string; owner: string; dialog: Dialog; order: (owner: string, text: string) => boolean; report: (line: string) => void; }): boolean {
  try {
    return order(owner, dialogOrder({ label, owner, dialog }));
  } catch (err) {
    report(`PANE DIALOG ${label}: the order to ${owner} could not be sent (${String((err as Error)?.message ?? err).split("\n")[0].slice(0, 160)}); it is tried again next tick.`);
    return false;
  }
}

/**
 * The order. The `Class:` line stands alone on the first line, because that is the token `prompt:session` records the order under in the failure ledger: an accepted order is one `recordFailure` line of the tool-drift kind, and a refused one is none, so the tick retries it.
 *
 * @param order the order's parts
 * @param order.label the session whose pane shows the dialog
 * @param order.owner the seat the order goes to
 * @param order.dialog the question and the choices read from the pane
 * @returns the order's text
 */
export function dialogOrder({ label, owner, dialog }: { label: string; owner: string; dialog: Dialog }): string {
  const read = `\`herdr --session org agent read ${herdrAgentName(label)} --source recent\``;
  return `Class: ${TOOL_DRIFT_KIND}\n\n`
    + `INCIDENT: ${label} is showing a menu or dialog that is waiting for a choice, and nobody is answering it (${homeProjectDeclaration().tracker[0].repo}#4437: an agent session never meets a dialog).\n`
    + `Question: ${dialog.question}\n`
    + `Choices:\n${dialog.choices.map((choice, i) => `  ${i + 1}. ${choice}`).join("\n")}\n`
    + `Pane: ${label}; read it with ${read}.\n`
    + (owner === label
      ? "This is your own pane and you own it: answer the dialog, then say on the row what chose it and why.\n"
      : `Owner: you (${owner}). Answer the dialog in ${label}'s pane (or re-prompt or restart that session), and say on the row what chose it. `
        + "This is raised once for this text and again only if the text changes.\n");
}

/**
 * The seat that owns a session, which is the seat the org already names for it: a `reviewer-<n>` and a `worker-<n>` are re-prompted by the first reader for rows
 * (`DEFAULT_ANSWERER`, `product-manager`), and a standing seat owns its own pane.
 *
 * @param label the session's label
 * @returns the seat the order goes to
 */
export function dialogOwner(label: string): string {
  return isWorkerSession(label) || /^reviewer-/.test(label) ? DEFAULT_ANSWERER : label;
}

/**
 * What a dialog IS, for "has the text changed": the question and the choices, never the rest of the pane (a clock or a spinner elsewhere on the screen is not a new dialog).
 *
 * @param dialog the dialog read from a pane
 */
export function dialogSignature(dialog: Dialog): string {
  return createHash("sha1").update(`${dialog.question}\n${dialog.choices.join("\n")}`).digest("hex").slice(0, 12);
}
