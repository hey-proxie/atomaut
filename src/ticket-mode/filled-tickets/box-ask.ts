// @ts-check
/**
 * Which of the fleet's boxes are kept from a filled run, and for whom (HEY-572): those a person's waiting run could use. The board does not know at a start whether a ticket will want a box; it knows when the run declares a box wait,
 * because the board gives the boxes out. So the rule acts there. PURE.
 */
import type { KeptBox } from "../wait-on/box-wait.types.ts";
import type { Reading, Wait } from "../wait-on/index.types.ts";
import { KEPT_KIND, waitKey } from "../wait-on/wait-types.ts";
import { waitText } from "../wait-on/wait-text.ts";
import { judgeWaits } from "../wait-on/wait-verdict.ts";
import { judgedWithKept, shouldRead } from "../wait-on/wait-watch.ts";
import type { Judged } from "../wait-on/wait-verdict.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { BoxAsk, FilledJudging } from "./give-way.types.ts";

/**
 * The waits of the run of `entry` that have not ended.
 * @param entry the run
 */
export function pendingWaitsOf(entry: Entry): readonly Wait[] {
  const ended = new Set((entry.working?.ended ?? []).map(waitKey));
  return (entry.working?.waits ?? []).filter((wait) => !ended.has(waitKey(wait)));
}

/**
 * What the people's runs of `entries` ask of the fleet's boxes: those that run, whose wait the board still reads (so has not woken them for), and wait for free boxes or on a fleet job that is not over.
 * @param entries the queue's entries
 * @param isFilled whether a run is filled
 * @param isOver whether the board's last read of a run's fleet job found it ended, while another item of its wait has not
 */
export function boxAsksOf(entries: readonly Entry[], isFilled: (entry: Entry) => boolean, isOver: (entry: Entry, job: Wait) => boolean): readonly BoxAsk[] {
  return entries.filter((entry) => isAsking(entry) && !isFilled(entry))
    .flatMap((entry) => pendingWaitsOf(entry).filter((wait) => wait.kind !== "fleetJob" || !isOver(entry, wait)).flatMap((wait) => askOf(entry.batch ?? entry.ticket.key, wait)));
}

/** Whether `entry` runs and the board still reads its wait. */
const isAsking = (entry: Entry): boolean => entry.phase === "running" && entry.working !== undefined && shouldRead(entry.working);

/** What the wait `wait` of the run `who` asks of the boxes: the ones it names; any of them for a number, the whole fleet or a fleet job, which may take any; none for another wait. */
function askOf(who: string, wait: Wait): readonly BoxAsk[] {
  if (wait.kind === "fleetJob") return [{ who, boxes: null }];
  if (wait.kind !== "fleetFree") return [];
  return [{ who, boxes: typeof wait.boxes === "object" ? wait.boxes : null }];
}

/**
 * The boxes `asks` keep, of those the box readings of `judged` list.
 * @param asks what the people's runs ask
 * @param judged the latest reading of the filled run's wait
 */
export function keptForPeople(asks: readonly BoxAsk[], judged: Judged): readonly KeptBox[] {
  const listed = judged.readings.flatMap((reading) => ("rows" in reading ? reading.rows.map(({ box }) => box) : []));
  return asks.flatMap(({ who, boxes }) => (boxes ?? listed).map((box) => ({ box, who })));
}

/**
 * `judged` with a filled run's wait for the whole free fleet left pending while a person's run asks for any box, since it would take them all. Unchanged when there is none to hold.
 * @param asks what the people's runs ask
 * @param judged the latest reading of the filled run's wait
 * @param now the board's clock, for the card's line
 */
export function withFleetKept(asks: readonly BoxAsk[], judged: Judged, now: number): Judged {
  if (asks.length === 0) return judged;
  const held = [...new Set(asks.map(({ who }) => who))].map((who) => ({ holder: who, kind: KEPT_KIND, label: who, boxes: null }));
  const readings = judged.readings.map((reading): Reading => ("held" in reading && reading.wait.kind === "fleetFree" ? { wait: reading.wait, status: "pending", held } : reading));
  if (readings.every((reading, index) => reading === judged.readings[index])) return judged;
  return { readings, readAt: judged.readAt, verdict: judgeWaits(readings), text: waitText(readings, now) };
}

/**
 * A filled run's wait as judged with what it may not have taken away: the boxes other runs were `given`, and those `asks` keep. A box both name is the one it was given to.
 * @param judged the latest reading of the filled run's wait
 * @param judging what is kept from it, and the board's clock
 * @param judging.given the boxes other runs were given
 * @param judging.asks what the people's runs ask
 * @param judging.at the time now, in ms
 */
export function judgedForFilled(judged: Judged, { given, asks, at }: FilledJudging): Judged | null {
  const kept = new Map([...keptForPeople(asks, judged), ...given].map((each) => [each.box, each]));
  return judgedWithKept(withFleetKept(asks, judged, at), [...kept.values()], at);
}
