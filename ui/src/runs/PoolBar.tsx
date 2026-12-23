import type { CiWeeksView, FlakesView, InterventionsView, QueueView, WeekCi } from "../api/types.ts";
import { settingsSectionHref } from "../shell/routes.ts";
import type { Pool } from "../settings/use-pool.ts";
import { PauseIcon } from "./icons.tsx";
import { idleFillText } from "../../../src/ticket-mode/board-view/idle-fill-text.ts";
import { poolOf, poolWords } from "./runs-model.ts";
import { useCiWeeks } from "./use-ci-weeks.ts";
import { useFlakes } from "./use-flakes.ts";
import { useHealth } from "./use-health.ts";

/**
 * The worker pool bar: whether workers are started, a square for each slot with one filled for each run holding one (the planning colour for a Planning run), what that comes to in words, the health number, what happens to
 * queued tickets, the way to the limit, and the button that pauses or starts workers. The numbers are the queue's own.
 * @param props the pool bar's props
 * @param props.queue the queue whose numbers the bar shows
 * @param props.pool the worker pool and its pause state
 * @param props.disabled whether the pause button is disabled
 */
export function PoolBar({ queue, pool, disabled }: Readonly<{ queue: QueueView; pool: Pool; disabled: boolean }>) {
  const words = poolWords(pool.paused === true ? "paused" : "started");
  return (
    <div className="pool-bar">
      <PoolTitle words={words} />
      <PoolSlots queue={queue} />
      <PoolControls words={words} pool={pool} disabled={disabled} />
    </div>
  );
}

function PoolTitle({ words }: Readonly<{ words: ReturnType<typeof poolWords> }>) {
  return (
    <div className="pool-title">
      <span className="pool-dot" />
      <span className="pool-title-text">{words.title}</span>
    </div>
  );
}

function PoolSlots({ queue }: Readonly<{ queue: QueueView }>) {
  const { slots, text } = poolOf(queue);
  const reads = usePoolReads();
  return (
    <div className="pool-slots">
      <PoolSlotRow slots={slots} text={text} />
      {queue.idleFill === undefined ? null : <span className="pool-note pool-idle-fill">{idleFillText(queue.idleFill)}</span>}
      <PoolNotes queue={queue} reads={reads} />
    </div>
  );
}

function PoolSlotRow({ slots, text }: Readonly<{ slots: ReturnType<typeof poolOf>["slots"]; text: string }>) {
  return (
    <>
      <div role="img" aria-label={text} className="slots">
        {slots.map((slot, index) => (
          <span key={index} className={`slot slot-${slot}`} />
        ))}
      </div>
      <span className="pool-busy">{text}</span>
    </>
  );
}

function PoolNotes({ queue, reads }: Readonly<{ queue: QueueView; reads: ReturnType<typeof usePoolReads> }>) {
  return (
    <>
      <HealthNumber health={reads.health} />
      <OrgChecks org={queue.afterMergeOrg} unreadable={queue.afterMergeUnreadable} />
      <FlakyTests flakes={reads.flakes} />
      <CiWeeksNote weeks={reads.ciWeeks} />
    </>
  );
}

function usePoolReads() {
  return { health: useHealth(), flakes: useFlakes(), ciWeeks: useCiWeeks() };
}

function PoolControls({ words, pool, disabled }: Readonly<{ words: ReturnType<typeof poolWords>; pool: Pool; disabled: boolean }>) {
  return (
    <>
      <span className="pool-note">{words.note}</span>
      <div className="pool-spacer" />
      <a className="pool-link" href={settingsSectionHref("workers")}>Change limit</a>
      <button type="button" className="ghost ghost-medium" disabled={disabled || pool.pauseState.kind === "saving"} onClick={pool.togglePause}><PauseIcon />{words.button}</button>
    </>
  );
}

/**
 * The count of After-merge checks the org itself has open past three days: the org verifies its own work, so the person sees only their own checks in the list, and this number says whether the org keeps up. Its title says how many
 * are open in all. Nothing from an instance that sends no count. A checks file that cannot be read is said, not counted as none: the list and the count would both read clean.
 * @param props the org's checks
 * @param props.org the org's open and stale checks, when the instance sends them
 * @param props.unreadable why the checks file cannot be read, when it cannot
 */
function OrgChecks({ org, unreadable }: Readonly<{ org: QueueView["afterMergeOrg"]; unreadable: QueueView["afterMergeUnreadable"] }>) {
  if (unreadable !== undefined) return <span className="pool-note pool-org-checks" title={unreadable}>Org checks: cannot be read</span>;
  if (org === undefined) return null;
  return <span className="pool-note pool-org-checks" title={`${org.open} After-merge checks the org verifies are open; this counts those older than 3 days and outside their window`}>Org checks open over 3 days: {org.stale}</span>;
}

/** The count `value` as the CI note writes it, its thousands separated. */
const count = (value: number): string => value.toLocaleString("en-US");

/**
 * A line of the CI note's title: the week `from` its Monday, with `soFar` after the date of a week still running, and its `weighted` minutes, `pushes` and `jobs`.
 * @param week the week's figures
 * @param week.from the date of the week's Monday
 * @param week.weighted its weighted CI minutes
 * @param week.pushes its pushes
 * @param week.jobs its jobs
 * @param soFar the text put after the date, such as so far, or empty
 */
const weekLine = ({ from, weighted, pushes, jobs }: WeekCi, soFar = ""): string => `week of ${from}${soFar}: ${count(weighted)} weighted min, pushes: ${count(pushes)}, jobs: ${count(jobs)}`;

/**
 * The weighted CI minutes of the last two complete `weeks`, so a fall is seen where the person looks: each week's dates, pushes and jobs, and the week so far, are in the title. A week the ledger was not kept for is left out rather
 * than shown as 0. Nothing while the first read is under way; a read that failed, or a ledger that cannot be read, is said.
 * @param props the CI weeks' props
 * @param props.weeks the last two complete weeks and the week so far, or the reason they cannot be read
 */
function CiWeeksNote({ weeks }: Readonly<{ weeks: CiWeeksView | null }>) {
  if (weeks === null) return null;
  if ("unreadable" in weeks) return <span className="pool-note pool-ci-weeks" title={weeks.unreadable}>CI weeks: cannot be read</span>;
  const { last, before, current } = weeks;
  const totals = [last === null ? null : `last week ${count(last.weighted)} wm`, before === null ? null : `week before ${count(before.weighted)} wm`].filter((total) => total !== null);
  const title = [...[last, before].filter((week) => week !== null).map((week) => weekLine(week)), weekLine(current, " so far")].join("\n");
  return <span className="pool-note pool-ci-weeks" title={title}>CI: {totals.length === 0 ? "no full week recorded yet" : totals.join(" · ")}</span>;
}

/**
 * The tests that need a fix: how many flaked three times in seven days, each named with its count in the title. Nothing while the list is unread (a read that failed) and nothing while no test needs a fix; a log that is there and cannot be read is said. An unreadable log is not an empty one: the list of flaky tests is unknown.
 * @param props the flaky tests' props
 * @param props.flakes the tests that flaked, or the reason the log cannot be read
 */
function FlakyTests({ flakes }: Readonly<{ flakes: FlakesView | null }>) {
  if (flakes === null) return null;
  if (flakes.unreadable !== undefined) return <span className="pool-note pool-flakes" title={flakes.unreadable}>Flaky tests: the flake log cannot be read</span>;
  if (flakes.tests.length === 0) return null;
  const { tests, limit, days } = flakes;
  return <span className="pool-note pool-flakes" title={tests.map(({ test, count, check }) => `${test} (${check}): flaked ${count} times in ${days} days`).join("\n")}>Flaky tests needing a fix: {tests.length} (flaked {limit}+ times in {days} days)</span>;
}

/**
 * The health number: today's person-interventions, with the last 7 days, each as its date and count, in the title. When the board settled stand-offs with no person today (a re-review that stayed not convinced, settled by the planner and the worker),
 * the words say so after the number, so the chairman sees that route work. Nothing while the number is unread or its read failed.
 * @param props the health number's props
 * @param props.health the person interventions by day, or null before the read
 */
function HealthNumber({ health }: Readonly<{ health: InterventionsView | null }>) {
  if (health === null) return null;
  const settled = health.days.at(-1)?.standoffs ?? 0;
  return <span className="pool-note pool-health" title={health.days.map(dayLine).join("\n")}>Person interventions today: {health.today}{settled > 0 ? `, stand-offs settled with no person: ${settled}` : ""}</span>;
}

/**
 * A day of the title: its date and count, the stand-offs the board settled with no person that day when it settled any, and the questions answered that day, automatically and by a person, apart, when any was.
 * An instance that sends no answer counts reads as none.
 * @param day the day's figures
 * @param day.date the day's date
 * @param day.total the day's count, as the title writes it
 * @param day.standoffs the stand-offs the board settled with no person that day
 * @param day.autoAnswers the questions answered automatically that day
 * @param day.personAnswers the questions a person answered that day
 */
function dayLine({ date, total, standoffs, autoAnswers = 0, personAnswers = 0 }: InterventionsView["days"][number]): string {
  const notes = [
    ...(standoffs > 0 ? [`${standoffs} stand-offs settled with no person`] : []),
    ...(autoAnswers + personAnswers > 0 ? [`questions answered: ${autoAnswers} automatically, ${personAnswers} by a person`] : []),
  ];
  return notes.length === 0 ? `${date}: ${total}` : `${date}: ${total} (${notes.join("; ")})`;
}
