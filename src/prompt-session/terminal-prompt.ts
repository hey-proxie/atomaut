/**
 * How an order is typed into a seat's terminal: the window is cleared or kept first, then the prompt goes in, and the text says who asked.
 */
import { prepareContext } from "../ticket-mode/seat-prompt/context-reset.ts";
import { addressed } from "../ticket-mode/seat-prompt/delivered-text.ts";
import { CONTEXT_ACTION } from "../ticket-mode/seat-prompt/context-window.ts";
import { herdrAgentName, ORG_SESSION } from "../agents/herdr-agents.ts";
import { attributed } from "./sender-identity.ts";

/** Prefix on {@link clearThenPrompt}'s return value when the PROMPT ITSELF failed -- the order never
 * reached the session, unlike a refused clear (text still went, just on a bloated context). A caller that
 * needs to tell "delivered anyway" apart from "never delivered" matches this rather than re-deriving it. */
export const PROMPT_REFUSED_PREFIX = "prompt refused: ";

/**
 * Prepare the window, then prompt -- {@link prepareContext} decides: a standing seat is cleared unless its previous order was recent
 * (#3440), a per-row instance or a persistent seat keeps its context and may instead be `/compact`ed over threshold (#2483/#2688/#3415).
 * Returns what was done to the window and what to report (`null` when the prompt landed).
 *
 * THE PROMPT IS {@link deliveredText}: clearing strips everything the session knew, so what it wakes to
 * must say who it is and who asked. `sender` is `null` (the default) for a caller that is not a known
 * session -- a systemd unit such as the nightly firing is named as unidentified, never guessed.
 *
 * @param run how herdr is called
 * @param order what is said, and to whom
 * @param order.label the seat the text goes to
 * @param order.text what is submitted to the seat
 * @param [options] `clock` is the seat's last-order record and the time (#3440); `sleep` is
 *   the clear's settle ({@link prepareContext}): real by default, injected only by a test that is not about
 *   the delay (#2546); `contextRoot` is the compact check's transcript root (#2688), and `sessions` the roster
 *   a persistent seat is read from (#3415), both the same way; `session` is the herdr session the seat lives in, `org` by default (HEY-103)
 * @param options.sender `sender` is `null` (the default) for a caller that is not a known session -- a systemd unit such as the nightly firing is named as unidentified, never guessed.
 * @param options.sleep `sleep` is the clear's settle ({@link prepareContext}): real by default, injected only by a test that is not about the delay (#2546)
 * @param options.contextRoot `contextRoot` is the compact check's transcript root (#2688), and `sessions` the roster a persistent seat is read from (#3415), both the same way
 * @param options.sessions `contextRoot` is the compact check's transcript root (#2688), and `sessions` the roster a persistent seat is read from (#3415), both the same way
 * @param options.clock `clock` is the seat's last-order record and the time (#3440)
 * @param options.session `session` is the herdr session the seat lives in, `org` by default (HEY-103)
 */
export function clearThenPrompt(run: (args: string[]) => string, order: { label: string; text: string; }, options: {
    sender?: string | null; sleep?: (ms: number) => void; contextRoot?: string; sessions?: string | URL;
    clock?: import("../ticket-mode/seat-prompt/order-clock.types.ts").OrderClock; session?: string;
} = {}) {
  return promptWithContext(run, order, options).report;
}

/**
 * {@link clearThenPrompt} AND WHAT IT DID TO THE WINDOW (#3440), for a caller that SAYS what happened to its own sender: `action` is a
 * {@link CONTEXT_ACTION} value, `report` is `clearThenPrompt`'s return. Same arguments.
 * @param run how herdr is called
 * @param order what is said, and to whom
 * @param order.label the seat the text goes to
 * @param order.text what is submitted to the seat
 * @param [options] its `session` is the herdr session the seat lives in, `org` by default
 * @param options.sender the sender
 * @param options.sleep the sleep
 * @param options.contextRoot the contextRoot
 * @param options.sessions the sessions
 * @param options.clock the clock
 * @param options.session its `session` is the herdr session the seat lives in, `org` by default
 *
 * It clears the seat first, because a raw herdr prompt skips the clear `wake.ts` applies, so a standing seat's context grows across unrelated topics. A re-prompt about the same draft is the one case for the raw call, since it keeps the reviewer's context.
 * The time is written only once the prompt landed, because the next order's keep-or-clear reads it. A refused clear is reported without failing the prompt, because the text already went on a context that is more expensive than it should be.
 */
export function promptWithContext(run: (args: string[]) => string, { label, text }: { label: string; text: string; }, { sender = null, sleep, contextRoot, sessions, clock, session = ORG_SESSION }: Parameters<typeof clearThenPrompt>[2] = {}): { action: string; report: string | null; } {
  const { action, refusal } = prepareContext(run, label, { sleep, contextRoot, sessions, clock, session });
  const followUp = action !== CONTEXT_ACTION.CLEARED;
  const refused = typePrompt({ run, session, label }, () => deliveredText({ label, text, sender }, { followUp, context: action }));
  if (refused !== null) return { action, report: refused };
  clock?.recordOrder(label);
  return { action, report: refusal };
}

/**
 * Builds the text with `prompt` and submits it to the seat `label`, in herdr's `session`, through `run`. Returns {@link PROMPT_REFUSED_PREFIX} and the first line of what was
 * thrown when it did not go, else `null`.
 */
export function typePrompt({ run, session, label }: { run: (args: string[]) => string; session: string; label: string; }, prompt: () => string): string | null {
  try {
    run(["--session", session, "agent", "prompt", herdrAgentName(label), prompt()]);
    return null;
  } catch (err: any) {
    return `${PROMPT_REFUSED_PREFIX}${String(err?.message ?? err).split("\n")[0].slice(0, 120)}`;
  }
}

/**
 * THE TEXT THE CLEARED SESSION RECEIVES: `wake.ts`'s `addressed`, the ONE function, around the asker and
 * the order. A second wrapper here would be a second place for the autonomy clause to drift (#2344).
 *
 * A SESSION NOT CLEARED FIRST is a per-row instance mid-row (#2483), whose window already holds the first-contact preamble, so
 * `followUp` gives it the one-line header instead (#2538); a standing seat, cleared, gets the whole of it.
 *
 * @param order what is said, by whom and to whom
 * @param order.label the seat the text is delivered to
 * @param order.text the order the seat is given
 * @param order.sender the session that asked, `null` for one that is not a known session
 * @param [how] `context` is what {@link prepareContext} did to the window (#3440)
 * @param how.followUp A SESSION NOT CLEARED FIRST is a per-row instance mid-row (#2483), whose window already holds the first-contact preamble, so `followUp` gives it the one-line header instead (#2538)
 * @param how.context `context` is what {@link prepareContext} did to the window (#3440)
 */
export function deliveredText({ label, text, sender }: { label: string; text: string; sender: string | null; }, { followUp = false, context }: { followUp?: boolean; context?: string; } = {}) {
  return addressed({ session: label, prompt: attributed(text, sender) }, label, { followUp, context });
}
