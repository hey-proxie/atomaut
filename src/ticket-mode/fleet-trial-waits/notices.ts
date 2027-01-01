// @ts-check
/**
 * The fleet's notices about idle trial boxes (HEY-673), asked for once a minute whether or not a run waits for boxes. A notice is delivered as an ask is, and ends no trial. A client that does not know
 * `trial notices` turns this call off and leaves the box waits as they are.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { FleetClientAbsentError } from "../fleet-boxes/read.ts";
import { answerOf } from "./answer.ts";
import type { Ask, Sync, WaitAnswer } from "./index.types.ts";
import { FleetTrialSubcommandUnknownError } from "./subcommand-unknown.ts";
import { FleetTrialUnknownError } from "./unknown.ts";
import { NOTICES_ARGUMENTS } from "./waiting.ts";

const ABOUT = "notices";

/** The notices of `sync`'s fleet nobody was told yet, or none when the call is not due or does not go through. It never rejects. */
export async function dueNotices(sync: Sync): Promise<readonly Ask[]> {
  const { context, memory, at } = sync;
  if (!memory.areNoticesDue(at)) return [];
  memory.noticesCalled(at);
  const called = await attemptAsync(async () => answerOf("notices", await context.fleetReads.fleetTrial(NOTICES_ARGUMENTS)));
  if (called.ok) return recordNotices(sync, called.value);
  noteFailure(sync, called.error);
  return [];
}

/** The notices of `answer`, after saying once, in `memory`, what of it could not be used. */
function recordNotices({ memory }: Sync, answer: WaitAnswer): readonly Ask[] {
  const trouble = troubleOf(answer);
  if (trouble === null) memory.wentWell(ABOUT);
  else memory.sayOnce(ABOUT, trouble);
  return answer.asks;
}

function troubleOf({ skipped, unread }: WaitAnswer): string | null {
  if (unread !== null) return `the fleet could not be read for the notices: ${unread}`;
  return skipped > 0 ? `left out ${skipped} malformed notices` : null;
}

/** Notes the `error` of a call made `at` in `memory`. A host with no client says nothing, since most hosts have no fleet; an older client is said once since the board started; any other failure once until the call next goes well. */
function noteFailure({ memory, at }: Sync, error: unknown): void {
  if (error instanceof FleetClientAbsentError) return memory.turnNoticesOff(at);
  if (!(error instanceof FleetTrialUnknownError || error instanceof FleetTrialSubcommandUnknownError)) return memory.sayOnce(ABOUT, messageOf(error));
  memory.turnNoticesOff(at);
  const lost = error instanceof FleetTrialSubcommandUnknownError ? "told of a queued job" : "asked";
  memory.sayOff(`${error.message}, so no holder of an idle trial box is ${lost}`);
}
