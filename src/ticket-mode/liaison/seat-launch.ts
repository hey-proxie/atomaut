/**
 * How a persistent seat is started, in a module of its own that imports nothing, so the board of a ticket-only host (`seat.ts`) starts the liaison with the same flags and first prompt as `startAbsentSeats` without loading
 * row mode, which resolves a project's checkout when it is imported (HEY-104). `wake/release-line-and-seats.ts` re-exports all three.
 * @module
 */

import type { SeatFlagsSpec } from "./seat-launch.types.ts";

/**
 * THE FLAGS A PERSISTENT SEAT IS STARTED WITH (#3539): the values `ceo` hand-started the `liaison` with on 2026-10-04, and the STARTING
 * values, not a finding. MODEL AND EFFORT ARE A CHOICE AND NOT A MEASUREMENT -- nobody has run the seat on another tier and recorded it
 * failing, which is `agent-practices.md`'s bar for raising one. THESE ARE THE DEFAULTS: a roster entry's own `model`, `effort` and `autocompact` replace
 * them for that seat ({@link seatStartFlags}, #4740).
 *
 * `--dangerously-skip-permissions` and the removed `AskUserQuestion` are the spawned engineer's reasoning ({@link agentArgs}): nobody is at the
 * terminal, so a seat that stops to ask is a seat that hangs `blocked` and takes no order. THE PROMPT GOES BEFORE THESE FLAGS, never after:
 * `--disallowedTools` takes a list and would swallow a trailing prompt as another tool name.
 */
export const SEAT_START_FLAGS = Object.freeze(["--model", "sonnet", "--effort", "medium", "--dangerously-skip-permissions",
  "--disallowedTools", "AskUserQuestion"]);

/**
 * THE FLAGS ONE SEAT IS STARTED WITH (#4740): {@link SEAT_START_FLAGS}, with `--model` and `--effort` taken from the roster entry's `model` and `effort`
 * when it declares them, and `--autocompact <window>` added ONLY when it declares `autocompact`. A seat declaring none gets {@link SEAT_START_FLAGS}
 * byte for byte, which is what keeps the tool project-agnostic.
 *
 * `autocompact` is the WINDOW the flag takes, and Claude Code compacts about `AUTO_COMPACT_TRIGGER_MARGIN_TOKENS` BELOW it (`worker-profile.ts`), so a
 * "compact at ~90k" is declared as `HAIKU_AUTOCOMPACT_WINDOW_TOKENS`, not 90,000 (which would trigger at 55,000). It goes BEFORE
 * `--dangerously-skip-permissions` so `--disallowedTools`, a list, stays the last flag and can never be followed by one it would swallow.
 */
export function seatStartFlags({ model, effort, autocompact }: SeatFlagsSpec = {}): string[] {
  const [modelFlag, defaultModel, effortFlag, defaultEffort, ...rest] = SEAT_START_FLAGS;
  const compact = autocompact === undefined ? [] : ["--autocompact", String(autocompact)];
  return [modelFlag, model ?? defaultModel, effortFlag, effort ?? defaultEffort, ...compact, ...rest];
}

/**
 * What a seat is told when the organisation starts it: who it is, and the brief to read. Nothing else, because the brief says what the seat
 * is for and the orders that follow carry the rest through {@link addressed}.
 * @param name the seat's name, which it uses wherever a command asks which session it is
 * @param brief the roster's `brief`, as the seat names it from the checkout it starts in (`settingsFileFromCheckout`)
 */
export function seatFirstPrompt(name: string, brief: string) {
  return `You are \`${name}\`, an org session in this repository. Use that name wherever a command asks which session you are `
    + `(\`--session=${name}\`). You are a persistent seat, started by the organisation: read your brief, \`${brief}\`, first. It says what you are `
    + "for and what you never do.";
}
