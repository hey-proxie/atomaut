/**
 * A `ready-pr` stop with paperwork missing is refused with all of it (HEY-375), counted like every refusal, so after {@link MAX_STOP_REFUSALS} the run ends and the board's own look holds the reviewer.
 * A pull request that cannot be read is let through, and said.
 */
import { checkOutcome } from "../ticket-source/outcome.ts";
import { HOOK_READ_MS } from "../paperwork/command-read.ts";
import type { PaperworkAnswer } from "../paperwork/command-read.types.ts";
import { missEntries, missList } from "../paperwork/list.ts";
import type { Judgment, OutcomeRead, StopIo } from "./stop-types.types.ts";
import type { PaperworkLists } from "./paperwork-stop.types.ts";

/** A read given less than this cannot answer, so it is not started. */
const LEAST_READ_MS = 3_000;

/**
 * The refusal the paperwork of a `ready-pr` outcome's pull requests earns, an allowance that says what could not be read, or null when there is nothing to say.
 * @param found the outcome file as it was read
 * @param io what the stop reads with
 */
export function paperworkStop(found: OutcomeRead, io: StopIo): Judgment | null {
  const checked = checkOutcome(found.text);
  if ("problem" in checked || checked.outcome.kind !== "ready-pr" || io.paperwork === undefined) return null;
  const { lists, unread } = readEach(checked.outcome.prs.map(({ url }) => url), io.paperwork);
  if (lists.length > 0) {
    return { ask: [...lists, ...unread, "Add all of it: edit each description (`pr:open edit`), push what belongs in a file, and write the outcome again."].join("\n"), stuck: "with paperwork missing, so this one is allowed and the board holds the reviewer until it is added" };
  }
  return unread.length > 0 ? { verdict: { code: 0, say: unread } } : null;
}

/** The read of `url` by `paperwork` in the `left` milliseconds of the stop. */
const readWithin = (url: string, left: number, paperwork: NonNullable<StopIo["paperwork"]>): PaperworkAnswer => (left > LEAST_READ_MS ? paperwork(url, left) : { unread: "no time was left in this stop" });

/** The lists of the pull requests at `urls` that miss something by `paperwork`, and a line for each not read; the reads share one hook's time. */
function readEach(urls: readonly string[], paperwork: NonNullable<StopIo["paperwork"]>): PaperworkLists {
  const lists: string[] = [];
  const unread: string[] = [];
  const deadline = Date.now() + HOOK_READ_MS;
  for (const url of urls) {
    const answer = readWithin(url, deadline - Date.now(), paperwork);
    if ("unread" in answer) unread.push(`ticket:hook: the paperwork of ${url} could not be read (${answer.unread}), so it is not checked here.`);
    else if (answer.misses.length > 0) lists.push(missList(url, missEntries(answer.misses)));
  }
  return { lists, unread };
}
