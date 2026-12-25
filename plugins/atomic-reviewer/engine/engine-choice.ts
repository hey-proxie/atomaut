/**
 * Which engine a review starts on (HEY-397), and which model Claude Code reviews with. PURE: of the reading of Codex's limits, the holds a limit message put on an engine, the setting and the time.
 */
import type { CodexLimits, LimitWindow } from "../limits/codex-limits.ts";

/** The product a review runs on. A model is what an engine runs. */
export type Engine = "codex" | "claude";

/** Until when (epoch ms) a limit message keeps an engine from starting a review. */
export type Holds = Readonly<Partial<Record<Engine, number>>>;

export const ENGINE_NAMES: Readonly<Record<Engine, string>> = { codex: "Codex", claude: "Claude Code" };

/** A window used above this has under 3% left, and counts as spent. */
export const SPENT_ABOVE_PERCENT = 97;

/** How long a limit message holds an engine when no spent window is on record. */
export const UNKNOWN_HOLD_MS = 60 * 60_000;

/**
 * Until when a limit message seen at `now` holds Codex: the later reset of the spent windows on record, or {@link UNKNOWN_HOLD_MS} from now when none is.
 * @param limits the newest reading
 * @param now the time the message is seen
 */
export function codexHoldUntil(limits: CodexLimits, now: number): number {
  const resets = spentWindows(limits, now).map(({ window }) => window.resetsAt);
  return resets.length === 0 ? now + UNKNOWN_HOLD_MS : Math.max(...resets);
}

/** The spent windows of `limits` at `now`: each above the line and not yet reset. A reading that is missing or unreadable has none. */
function spentWindows(limits: CodexLimits, now: number): { name: string; window: LimitWindow }[] {
  if (limits.kind !== "read") return [];
  const windows = [{ name: "5-hour", window: limits.fiveHour }, { name: "weekly", window: limits.week }];
  return windows.filter(({ window }) => window.usedPercent > SPENT_ABOVE_PERCENT && window.resetsAt > now);
}

/** `at` (epoch ms) as `2026-12-26 22:02Z`. */
export const utcOf = (at: number): string => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")}Z`;

/** What the choice is made from. */
export type EngineFacts = Readonly<{ limits: CodexLimits; holds: Holds; fallback: boolean; now: number }>;

/**
 * The engine a review starts on at `now`, or why none does: Codex until it is spent, then Claude Code when `fallback` is set and Claude is not held by a limit of its own. A reading or hold past its
 * reset no longer counts, so the return to Codex needs no timer.
 * @param facts what the choice is made from
 * @param facts.limits the newest reading of Codex's limits
 * @param facts.holds what limit messages hold
 * @param facts.fallback whether Claude Code is set as the second engine
 * @param facts.now the time of the choice
 */
export function chooseEngine({ limits, holds, fallback, now }: EngineFacts): Readonly<{ engine: Engine }> | Readonly<{ refusal: string }> {
  const codex = codexSpent(limits, holds, now);
  if (codex === null) return { engine: "codex" };
  const spent = `${codex.what} is spent until ${utcOf(codex.until)}`;
  if (!fallback) return { refusal: `${spent}, and no tickets.providers.reviewer.fallbackEngine is set, so a review starts after that` };
  const claude = holds.claude !== undefined && holds.claude > now ? holds.claude : null;
  if (claude === null) return { engine: "claude" };
  return { refusal: `${spent}, and Claude Code's limit is spent until ${utcOf(claude)}, so a review starts again at ${utcOf(Math.min(codex.until, claude))}` };
}

/** When Codex can review again by the reading `limits` and the `holds`, with what is spent, or null while it can at `now`. */
function codexSpent(limits: CodexLimits, holds: Holds, now: number): { until: number; what: string } | null {
  const windows = spentWindows(limits, now);
  const held = holds.codex !== undefined && holds.codex > now ? holds.codex : null;
  if (windows.length === 0 && held === null) return null;
  const until = Math.max(...windows.map(({ window }) => window.resetsAt), ...(held === null ? [] : [held]));
  const what = windows.length === 0 ? "Codex's usage limit" : `Codex's ${windows.map(({ name }) => name).join(" and ")} limit`;
  return { until, what };
}

const isOpus = (model: string): boolean => /opus/i.test(model);
const isSonnet = (model: string): boolean => /sonnet/i.test(model);

/**
 * The model Claude Code reviews with, so that it is not the one that wrote the change: `sonnet` when an Opus model wrote it, else `opus`. `authorModels` lists the run's own model first; where both
 * wrote, the run's model decides.
 * @param authorModels the models that wrote the change, the run's first
 */
export function claudeModelFor(authorModels: readonly string[] = []): "opus" | "sonnet" {
  if (!authorModels.some(isOpus)) return "opus";
  return isSonnet(authorModels[0]) ? "opus" : "sonnet";
}
