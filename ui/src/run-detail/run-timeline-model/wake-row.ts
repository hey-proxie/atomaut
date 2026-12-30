import type { Wait } from "../../../../src/ticket-mode/wait-on/index.types.ts";
import { WAIT_ITEM_SEPARATOR } from "../../../../src/ticket-mode/wait-on/wait-types.ts";
import type { TimelineRow } from "../run-timeline-model.types.ts";
import { joined } from "./row-words.ts";
import type { WakeEvent } from "./wake-row.types.ts";

/** The words for the kind an item of a `wake` event's `wait` begins with, as the board's card says them (HEY-43). */
const WAIT_WORDS: Readonly<Record<string, string | undefined>> = { fleetJob: "fleet job", ciRun: "CI run", pullRequest: "pull request", ticket: "ticket", session: "the person's session:", fleetLease: "fleet lease", fleetFree: "the fleet to be free", fleetBoxes: "free boxes:", background: "background work", file: "file" } satisfies Record<Wait["kind"] | "background" | "fleetBoxes", string>;

/** The row of the wake prompt `event`, sent `ago`: that the board woke the worker and why, or that herdr refused the prompt. PURE. */
export function wakeRow(event: WakeEvent, ago: string): TimelineRow {
  if (!event.accepted) return { text: "The board's wake prompt was refused", when: joined(ago, event.refusal ?? null), tone: "amber" };
  const woke = "The board woke the worker because";
  if (event.why === "late") return { text: `${woke} its wait passed its deadline`, when: joined(ago, event.pending === undefined ? null : `still pending: ${event.pending}`), tone: "amber" };
  return { text: `${woke} ${waitWords(event.wait)} ${event.why}`, when: ago, tone: event.why === "failed" ? "red" : "grey" };
}

/** A `wake` event's `wait` in words, item by item; as it is written when an item of `wait` begins with a kind this page does not know, so nothing is hidden. PURE. */
function waitWords(wait: string): string {
  const items = wait.split(WAIT_ITEM_SEPARATOR).map((item) => {
    const [kind, ...id] = item.split(" ");
    return WAIT_WORDS[kind] === undefined ? null : [WAIT_WORDS[kind], ...id].join(" ");
  });
  return items.includes(null) ? wait : items.join(WAIT_ITEM_SEPARATOR);
}
