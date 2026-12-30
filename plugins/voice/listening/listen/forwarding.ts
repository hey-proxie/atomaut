import type { InboundEvent, ListenOptions } from "../../../../src/messaging/providers/provider-contract.types.ts";
import type { AcceptContext, Said } from "../listen.types.ts";
import type { ForwardContext } from "./forwarding.types.ts";
import { secondsOf, wholeDatabase } from "./log-figures.ts";

/** Who the provider vouches is speaking: whoever is in the room. */
export const IDENTITY = Object.freeze({ from: "voice:room" });

/** What goes before a message said over a spoken reply: the liaison's brief says what a cut reply means. */
export const TALKED_OVER = "(Said over your spoken reply, which was cut off: they heard only its start.)";

const MICROSECONDS_PER_MS = 1000;

/** Puts `text`, heard as `said` says, through core's door. The classifier's answer, such as the refusal of a secret, is spoken back; `context` is what it is forwarded with. */
export function forwardUtterance(text: string, said: Said, context: ForwardContext): void {
  const { options, ports, lanes, log } = context;
  const handled = acceptUtterance(text, { options, now: ports.now });
  if (handled.action === "forward") {
    log(`voice: forwarded an utterance voiced for ${secondsOf(said.voicedMs)} s (${wholeDatabase(said.level)} dBFS)`);
    lanes.forwarding.add("forwarding a message", () => frontThenForward(text, handled.accepted, context));
  }
  else if (handled.action === "reply") lanes.sounds.start(ports.send({ text: handled.text }));
}

/**
 * Asks the front about `text`, when there is one, and says its sentence without waiting for it to end; then gives `accepted` to the liaison, unless the front answered it
 * alone. With no front, `accepted` goes straight on. The front is in `ports`, the forwarding in `options`, and its sentence plays in `lanes`.
 */
async function frontThenForward(text: string, accepted: Parameters<NonNullable<ListenOptions["onForward"]>>[0], { options, ports, lanes }: ForwardContext): Promise<void> {
  const { front } = ports;
  const answer = front === undefined ? { say: "", pass: true } : await front.answer(text.replace(TALKED_OVER, "").trim());
  if (answer.say !== "") lanes.sounds.start(front?.say(answer) ?? Promise.resolve());
  if (answer.pass) await options.onForward?.(accepted);
}

/** An event of the room saying `text`, accepted by core's `options`. Its id is never used twice, across restarts too: the clock `now`, unless it went back. */
function acceptUtterance(text: string, { options, now }: AcceptContext) {
  const { inbound, offsets } = options;
  if (inbound.accept === undefined) throw new Error("core handed the voice listener no inbound.accept");
  const id = Math.max((offsets.read() ?? 0) + 1, now() * MICROSECONDS_PER_MS);
  offsets.write(id);
  const event: InboundEvent = { id, from: IDENTITY.from, kind: "message", text };
  return inbound.accept(event);
}
