// @ts-check
/** module: Claude Code's limit menu on a pane: whether it shows, what it says is spent, and cancelling it */
import { LIMIT_UNREADABLE_HOLD_MS, spentOnPane } from "../../../accounts/account-limit-message.ts";
import type { SpentAllowance } from "../../../accounts/account-limit-message.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { HERDR_CALL_MS } from "../../pool/pool-herdr.ts";
import type { RunPlace } from "../../pool/pool-paths.types.ts";
import { agentTargetAsync, readScreen } from "../../pool-resume/pool-resume.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { AllowanceHold, AllowanceRead } from "../allowance.types.ts";
import { CLEAR, spentRead, UNKNOWN } from "./read-results.ts";

/** The two lines of Claude Code's limit menu that say it is the limit menu, not another dialog (captured 2026-10-14, Claude Code 2.1.299). */
const MENU_LINES = [/stop and wait for limit to reset/i, /switch to usage credits/i];

/**
 * Whether a pane shows Claude Code's limit menu. PURE.
 *
 * @param pane the pane's visible text
 */
export const isShowingLimitMenu = (pane: string): boolean => MENU_LINES.every((line) => line.test(pane));

/** What a hold read from a limit menu whose message has scrolled away says it was refused with. */
const MENU_ONLY = "Claude Code's limit menu";

/**
 * What the run's pane says of its allowance: spent on the limit menu, or clear. A pane that cannot be read is unknown.
 *
 * @param context the pool's context, which reads the pane
 * @param entry the run's entry on the queue
 * @param place where the run's agent is in herdr
 */
export async function paneAllowance(context: PoolContext, entry: Entry, place: RunPlace): Promise<AllowanceRead> {
  try {
    return readOfSpent(spentOnLimitMenu(await visiblePane(context, place), context.now(), entry.allowance));
  } catch {
    return UNKNOWN;
  }
}

function readOfSpent(spent: SpentAllowance | null): AllowanceRead {
  return spent === null ? CLEAR : spentRead(spent);
}

async function visiblePane(context: PoolContext, place: RunPlace): Promise<string> {
  return context.herdrCall(["--session", context.settings.herdrSession, "agent", "read", await agentTargetAsync(context, place), "--source", "visible"], HERDR_CALL_MS);
}

/**
 * The allowance a pane shows spent, or null: the message on a line of its own above the limit menu, with its reset fixed from `now`. A pane has no time, so the same short-form
 * message read again after its reset would name the next day's: a message the run is already held on keeps the reset it was held with. A menu whose message has scrolled away is
 * still the limit: it is held {@link LIMIT_UNREADABLE_HOLD_MS} from `now`, or for as long as the hold already recorded says. PURE.
 *
 * @param pane the pane's visible text
 * @param now the clock, in milliseconds
 * @param held the hold the run already has, if any
 */
export function spentOnLimitMenu(pane: string, now: number, held?: AllowanceHold): SpentAllowance | null {
  if (!isShowingLimitMenu(pane)) return null;
  const shown = spentOnPane(pane, now);
  if (shown === null) return { text: MENU_ONLY, until: held?.until ?? now + LIMIT_UNREADABLE_HOLD_MS };
  return held?.text === shown.text ? { ...shown, until: held.until } : shown;
}

/** How long Claude Code is given to redraw after the Esc that closes its limit menu: the message that follows is not sent while the screen still shows the menu (HEY-427). */
const MENU_CLOSE_MS = 2000;

/**
 * Cancel the limit menu on a run's pane, as its own `Esc to cancel` line says, so a prompt reaches the agent. False when the pane shows no limit menu, or herdr would not take the key.
 *
 * @param context the pool's context, which reads and sends keys to the pane
 * @param place where the run's agent is in herdr
 */
export async function cancelLimitMenu(context: PoolContext, place: RunPlace): Promise<boolean> {
  const screen = await readScreen(context, place);
  if (screen === null || !isShowingLimitMenu(screen) || !(await escapeLimitMenu(context, place))) return false;
  await context.wait(MENU_CLOSE_MS);
  return true;
}

async function escapeLimitMenu(context: PoolContext, place: RunPlace): Promise<boolean> {
  try {
    await context.herdrCall(["--session", context.settings.herdrSession, "agent", "send-keys", await agentTargetAsync(context, place), "esc"], HERDR_CALL_MS);
    return true;
  } catch {
    return false;
  }
}
