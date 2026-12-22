/**
 * Split out of `src/agent-tool-update.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: CLAUDE_REGISTRY_LATEST, Deps, PLAIN_DIALOGS, SMOKES, SmokeKind, SmokeRaw, SmokeStatus, TOOLS, TOOL_DRIFT_KIND, Tool, Versions, closeSmokeWorkspace, flip, newer, plainDialogOnScreen, productOfSeat, readDaemonSettings. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { existsSync, readFileSync, renameSync, symlinkSync } from "node:fs";
import { type FailureEvent, type RecordResult } from "./failure-ledger.ts";

/** The incident's kind, the epic's class. Not seeded in `FAILURE_KINDS`, which a test pins at the six first-move kinds; `repeatsIn` reads any key. */
export const TOOL_DRIFT_KIND = "tool-drift-interactive-prompt";

export const TOOLS = ["codex-cli", "codex-daemon", "claude-code"] as const;

export type Tool = (typeof TOOLS)[number];

export type Versions = Record<Tool, string>;

export type SmokeKind = "reviewer" | "worker";

/** Which tools each smoke exercises: a reviewer is Codex (the CLI starts it, the daemon serves it), a worker is Claude Code. */
export const SMOKES: readonly { kind: SmokeKind; product: "codex" | "claude"; tools: readonly Tool[] }[] = [
  { kind: "reviewer", product: "codex", tools: ["codex-cli", "codex-daemon"] },
  { kind: "worker", product: "claude", tools: ["claude-code"] },
];

/**
 * What the seam saw. `opened: false` is a scratch pane that could not be made (herdr unreachable), which proves nothing either way. `started: false` is an agent that did not
 * reach readiness inside the bound, with whatever the pane said. `pane: null` is a pane that could not be read after a start that reported ready.
 */
export type SmokeRaw = { opened: false, why: string } | { opened: true, started: boolean, pane: string | null, why?: string };

/**
 * `prompt` reached it with no dialog; `dialog` stands at one; `not-ready` never became ready. `unrun` and `unread` are UNPROVEN, which is neither a pass nor a failure:
 * a revert on a reading nobody made would strand the host's reviewers for a fault in the check.
 */
export type SmokeStatus = "prompt" | "dialog" | "not-ready" | "unrun" | "unread";

export type Deps = {
  /** The three installed versions. Throws, naming the tool, when one cannot be read. */
  installed: () => Versions;
  /** One target per tool; a tool absent from the answer has no target and is named. */
  targets: () => Partial<Record<Tool, string>>;
  /** Every seat mid-turn, or `null` when the listing could not be read (which HOLDS the move: unknown is not idle). */
  working: () => string[] | null;
  /** What switching the daemon's own update loop off would do, as words, without doing it. Throws when it cannot read. */
  pinDaemonReading: () => string;
  /** Switch the daemon's own update loop off. Returns what it did, as words. Throws when it cannot. */
  pinDaemon: () => string;
  move: (tool: Tool, to: string, from: string) => void;
  revert: (tool: Tool, to: string) => void;
  smoke: (kind: SmokeKind) => SmokeRaw;
  /** The dialog a screen shows, or `null`. */
  dialogOf: (screen: string) => string | null;
  record: (events: FailureEvent[]) => RecordResult;
  now: () => number;
  sleep: (ms: number) => void;
};

/** A plain text check for a screen that stops a session until a person answers: the shapes `PROMPT_SCREENS` (`wake.ts`, #3458) names, plus the ones an update itself raises. */
const PLAIN_DIALOGS: readonly { name: string, any: RegExp[] }[] = [
  { name: "a trust prompt", any: [/do you trust (?:the )?(?:files|contents)/i] },
  { name: "Codex's working-directory picker", any: [/working directory[\s\S]*(?:use|resume)[^\n]*(?:session|current) directory/i] },
  { name: "an update prompt", any: [/update (?:available|now)[\s\S]{0,200}(?:skip|later|enter|\[y\/n\])/i, /press enter to continue/i] },
  { name: "a confirmation prompt", any: [/\[y\/n\]|\(y\/n\)|\byes\b[^\n]*\bno\b[^\n]*\?\s*$/im] },
  { name: "a permission or onboarding dialog", any: [/bypass permissions mode[\s\S]*(?:accept|yes)/i, /choose the text style|select (?:a )?(?:login|theme)|let'?s get started/i] },
];

/** The registry's answer for the newest Claude Code release (the package the native installer's `claude` is built from). */
export const CLAUDE_REGISTRY_LATEST = "https://registry.npmjs.org/@anthropic-ai/claude-code/latest";

/** The newer of two `major.minor.patch` strings by number. */
export const newer = (first: string, second: string): string => {
  const [firstParts, secondParts] = [first, second].map((v) => v.split(".").map((n) => Number.parseInt(n, 10) || 0));
  for (let i = 0; i < 3; i += 1) if ((firstParts[i] ?? 0) !== (secondParts[i] ?? 0)) return (firstParts[i] ?? 0) > (secondParts[i] ?? 0) ? first : second;
  return first;
};

export function closeSmokeWorkspace({ herdr, workspace }: { herdr: (args: string[]) => string; workspace: string }): void {
  try { herdr(["--session", "org", "workspace", "close", workspace]); } catch { /* reported by the next run's `unknown` seat; nothing to add here */ }
}

/** Point `link` at `to`, atomically: a symlink made beside it and renamed over it, so there is never an instant with no link. */
export function flip(link: string, to: string): void {
  const next = `${link}.agent-tool-update`;
  try { renameSync(next, `${next}.old`); } catch { /* none left behind */ }
  symlinkSync(to, next);
  renameSync(next, link);
}

/** The daemon's settings file as an object, `{}` when it is missing. Throws when the file is not a JSON object. */
export function readDaemonSettings(file: string): Record<string, any> {
  if (!existsSync(file)) return {};
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${file} is not a JSON object`);
  return parsed;
}

/**
 * WHICH PRODUCT A SEAT RUNS, from its herdr label (agent-org#665). This is the ONE place a label becomes a product, so a third product is one edit here and a line in
 * {@link SMOKES}. A reviewer is Codex; the seats the org runs on Claude Code are the persistent `ceo`, `orchestrator` and `product-manager` and every `worker-…`. Anything else
 * (a scratch `smoke-…` pane, a role added later) is `null`: its product is NOT KNOWN, and {@link toolsHeldBy} holds it for every tool being moved rather than guess it idle.
 * @returns the product the seat runs, or `null` when the label names neither rule.
 */
export function productOfSeat(label: string): "codex" | "claude" | null {
  if (label === "reviewer" || label.startsWith("reviewer-")) return "codex";
  if (["ceo", "orchestrator", "product-manager"].includes(label) || label.startsWith("worker-")) return "claude";
  return null;
}

/** @returns the dialog `screen` shows, or `null`. */
export function plainDialogOnScreen(screen: string): string | null {
  return PLAIN_DIALOGS.find((d) => d.any.some((pattern) => pattern.test(screen)))?.name ?? null;
}
