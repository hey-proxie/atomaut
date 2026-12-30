/**
 * The proof of a move: each seat kind is smoke-started, and what its screen shows is judged.
 */
import type { Dependencies } from "../agents/agent-tool-update.types.ts";
import { describe } from "./host-seams/cause-words.ts";
import { SMOKES } from "./host-seams/tool-names.ts";
import type { SmokeKind, SmokeRaw } from "./index.types.ts";
import type { DialogOf, PlainDialog, SmokeResult } from "./smoke-verdict.types.ts";

/** A plain text check for a screen that stops a session until a person answers: the shapes of #3458, plus the ones an update itself raises. */
const PLAIN_DIALOGS: readonly PlainDialog[] = [
  { name: "a trust prompt", any: [/do you trust (?:the )?(?:files|contents)/i] },
  { name: "Codex's working-directory picker", any: [/working directory[\s\S]*(?:use|resume)[^\n]*(?:session|current) directory/i] },
  { name: "an update prompt", any: [/update (?:available|now)[\s\S]{0,200}(?:skip|later|enter|\[y\/n\])/i, /press enter to continue/i] },
  { name: "a confirmation prompt", any: [/\[y\/n\]|\(y\/n\)|\byes\b[^\n]*\bno\b[^\n]*\?\s*$/im] },
  { name: "a permission or onboarding dialog", any: [/bypass permissions mode[\s\S]*(?:accept|yes)/i, /choose the text style|select (?:a )?(?:login|theme)|let'?s get started/i] },
];

const oneLine = (text: string, max = 200): string => text.split("\n").map((line) => line.trim()).filter((line) => line !== "").slice(-3).join(" | ").replaceAll(/[\t\r]/g, " ").slice(0, max);

export const hasFailed = (smoke: SmokeResult): boolean => smoke.status === "dialog" || smoke.status === "not-ready";

/**
 * Smoke-starts each kind in {@link SMOKES}, in order, and judges what each one saw.
 * @param dependencies the seams the smoke starts and reads through
 */
export function smokeEachKind(dependencies: Dependencies): SmokeResult[] {
  const smokes: SmokeResult[] = [];
  for (const { kind } of SMOKES) smokes.push(judgeSmoke(kind, smokeRawOf(dependencies, kind), dependencies.dialogOf));
  return smokes;
}

/**
 * What the smoke start of one kind saw, or the refusal to open its pane.
 * @param dependencies the seams the smoke start goes through
 * @param kind the seat kind that was smoke-started
 */
function smokeRawOf(dependencies: Dependencies, kind: SmokeKind): SmokeRaw {
  try {
    return dependencies.smoke(kind);
  } catch (error) {
    return { opened: false, why: describe(error) };
  }
}

/**
 * @param kind the seat kind that was smoke-started
 * @param raw what the seam saw
 * @param dialogOf reads the dialog a screen shows, or `null`
 * @returns the smoke's verdict from what the seam saw. A dialog on the screen outranks a start that reported ready.
 */
export function judgeSmoke(kind: SmokeKind, raw: SmokeRaw, dialogOf: DialogOf): SmokeResult {
  if (!raw.opened) return { kind, status: "unrun", pane: "", detail: `no scratch pane could be opened (${oneLine(raw.why, 120)})` };
  const dialog = raw.pane === null ? null : (dialogOf(raw.pane) ?? plainDialogOnScreen(raw.pane));
  const pane = raw.pane === null ? "" : oneLine(raw.pane);
  if (dialog !== null) return { kind, status: "dialog", pane, detail: `a dialog is on the screen: ${dialog}` };
  if (!raw.started) return { kind, status: "not-ready", pane, detail: `it never reached its first prompt${raw.why ? ` (${oneLine(raw.why, 120)})` : ""}` };
  if (raw.pane === null) return { kind, status: "unread", pane, detail: "it reported ready but its screen could not be read, so no dialog is ruled out" };
  return { kind, status: "prompt", pane, detail: "reached its first prompt with no dialog" };
}

/**
 * @param screen the pane text the dialog is read from
 * @returns the dialog `screen` shows, or `null`.
 */
export function plainDialogOnScreen(screen: string): string | null {
  return PLAIN_DIALOGS.find((d) => d.any.some((pattern) => pattern.test(screen)))?.name ?? null;
}
