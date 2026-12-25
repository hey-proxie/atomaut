/**
 * The two settings a prune run reads from the host before it walks the trees: the ticket-mode hold, and the open-PR hold flag in the canary state.
 */
import { existsSync, readFileSync } from "node:fs";
import { stateEntryPath } from "../host/host-config.ts";
import { OPEN_PR_HOLD_FLAG } from "../lib/open-pr-hold-flag.ts";
import type { TicketHold } from "../ticket-mode/worktree-ready/worktree-hold.types.ts";
import { ticketWorktreeHold } from "../ticket-mode/worktree-ready/worktree-hold.ts";

/** The canary state file's name: `CANARY_STATE_FILE` in org-health.ts. The open-PR test writes that name and reads it back through `openPrHoldOn`. */
const CANARY_FILE = "machinery-canary.json";

/**
 * HEY-84: the hold over ticket-mode trees, from this machine's ticket settings (the host file `env` names) and the board's queue. Settings that
 * cannot be read (a host without ticket mode) hold nothing, and `notice` is the line that says so: a prune that stopped there would leave every
 * other tree on the host unpruned. Anything else that fails here ends the run, which removes nothing. The modules are imported late, so that a caller of this file's other
 * names does not load ticket mode.
 */
export async function ticketHoldFrom(env: Record<string, string | undefined> = process.env): Promise<{ hold: TicketHold; notice: string | null; }> {
  const read = await ticketSettingsIn(env);
  if ("unreadable" in read) return { hold: () => null, notice: `ticket worktrees: not held (ticket settings unreadable: ${read.unreadable})` };
  const { isLive, SETTLED } = await import("../ticket-mode/queue/queue-entries-and-outcomes.ts");
  const { queueFileOf } = await import("../install/instance-queue.ts");
  const { settings } = read;
  return { hold: ticketWorktreeHold({ worktreeRoot: settings.worktreeRoot, queuePath: queueFileOf(settings), settled: SETTLED, isLive }), notice: null };
}

/** The ticket settings of the host file `env` names, or the first line of why they cannot be read. */
async function ticketSettingsIn(env: Record<string, string | undefined>) {
  const { readTicketSettings } = await import("../ticket-mode/settings/settings.ts");
  try {
    return { settings: readTicketSettings(env) };
  } catch (error) {
    return { unreadable: String((error as Error).message).split("\n")[0] };
  }
}

/**
 * #1167: whether `prune.holdOpenPr` is ON in the canary state. Read in `main()` and nowhere else. An absent state file is the
 * empty state (flag OFF); an unreadable one is OFF too, with a line saying so. `dir` is for tests.
 * A host with no declaration reads the flag OFF rather than stopping the prune.
 * @param [dir]
 */
export async function openPrHoldOn(dir?: string): Promise<boolean> {
  try {
    const path = `${dir ?? stateEntryPath("")}/${CANARY_FILE}`;
    return flagOnIn(existsSync(path) ? readFileSync(path, "utf8") : null, OPEN_PR_HOLD_FLAG);
  } catch (error) {
    process.stderr.write(`${OPEN_PR_HOLD_FLAG}: ${CANARY_FILE} is unreadable (${String((error as Error).message).split("\n")[0]}); the flag reads OFF.\n`);
    return false;
  }
}

/**
 * `machineryFlagOn(parseCanaryState(text), name)` from org-health.ts, written out here: org-health is a hub whose import graph reaches `gh`,
 * and the prune must not reach it for one flag (`host-units.ts`'s `ghSpawnReachedFrom` walks the closure). The test holds the two equal over
 * the same texts. Absent or empty is OFF; a text that is not `{ flags, samples, memo }` throws; a flag is ON only when its record says `on: true`.
 *
 * @param text the canary state file's text, or null when it is absent
 * @param name the flag to read
 */
function flagOnIn(text: string | null, name: string): boolean {
  if (text === null || text.trim() === "") return false;
  const raw = JSON.parse(text) as { flags?: Record<string, { on?: boolean; } | undefined>; samples?: unknown; };
  const isMalformedState = typeof raw !== "object" || raw === null || typeof raw.flags !== "object" || !Array.isArray(raw.samples);
  if (isMalformedState) throw new Error(`${CANARY_FILE} is not { flags, samples, memo }`);
  return raw.flags?.[name]?.on === true;
}
