/** The lines every brief must carry, and why a brief without them sends no alert. */
import { briefText } from "./brief-lines.ts";
import type { RowComment } from "./latest-brief.types.ts";
import type { BriefLinesReading } from "./required-lines.types.ts";

/**
 * **THE ALERT IS A BRIEF, NOT A TICKET WITH A HEADER (chairman, 2026-10-03 a11ign/a11ign#3335; 2026-10-04 #3412).** Nine alerts went out as a
 * row title and nothing else; then they went out as `Needs you: <repo>#<n> <title>` over three lines, and he said that is a ticket. The
 * message now OPENS with what is happening and carries the rest of the brief; the row's number and title are in it nowhere, and the link,
 * which the core puts last, is the only reference. The newest org brief must carry every line below or no alert is sent. `Checked:` is a
 * claim the source cannot re-read (whether a machine is already switched on is a fact about the machine); what it can do is refuse an
 * alert whose labeller did not say what they read. Whether the words are plain English is the labeller's rule (E3), not a check here.
 */
const BASE_LABELS = ["What is happening", "Ask", "Only you because", "Checked", "How long", "Unblocks"];

/** A brief that offers options (a `chairman-options` block) must also say which it would pick and what that costs. */
const OPTION_LABELS = ["Recommend", "Trade-off"];

/** A brief with no options is a physical or account ask: its author must have said why the chairman's own Claude session cannot do it. */
const NOT_HIS_CLAUDE = "Not the chairman's Claude session because";

/**
 * None of these hints may contain `chairman-options`, so a grep for it finds only an options-block problem.
 */
const MISSING_HINTS = new Map([
  ["Recommend", "a brief that offers options must say which one it recommends"],
  ["Trade-off", "a brief that offers options must say what choosing the recommendation costs"],
  [NOT_HIS_CLAUDE, "a brief that offers no choice is a request for him alone, so it must say why his own Claude session cannot do it"],
]);

/**
 * Returns why no alert is sent, in words the log can show on its own
 * @param brief the newest org brief, or null when there is none
 * @param missing the labels the brief lacks
 */
export function refusalReason(brief: RowComment | null, missing: string[]): string {
  if (brief === null) return `alert not sent: the row has no brief for the chairman from an org account, so nothing says what he is to do`;
  const hints = missing.flatMap((label) => MISSING_HINTS.get(label) ?? []);
  const why = hints.length > 0 ? ` (${hints.join("; ")})` : "";
  return `alert not sent: the newest brief for the chairman has no ${missing.map((label) => `"${label}:"`).join(", ")} line${why}`;
}

/**
 * `body`: the whole comment
 * `labels`: the lines this brief must carry
 * Returns each required line as one plain `Label: text` line; `missing` names every label with no text after it
 */
export function readBriefLines(body: string, labels: string[]): BriefLinesReading {
  const lines = [];
  const missing = [];
  for (const label of labels) {
    const text = briefText(body, label);
    if (text === "") missing.push(label);
    else lines.push(`${label}: ${text}`);
  }
  return { lines, missing };
}

/** Returns every label a brief that offers no options must carry, in the order the message shows them */
export function requiredPlainLabels(): string[] {
  return [...BASE_LABELS, NOT_HIS_CLAUDE];
}

/** Returns every label a brief that offers options must carry, in the order the message shows them */
export function requiredOptionLabels(): string[] {
  return [...BASE_LABELS, ...OPTION_LABELS];
}
