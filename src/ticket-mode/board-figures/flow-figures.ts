// @ts-check
/**
 * The board's figures for "How work flows" (HEY-497): the retro's stage times and pull requests of the last 7 days, the Claude and Codex allowance used, the release's deploy and what each skill cost (HEY-678). PURE. Every figure of work is taken from a
 * `RetroAnswer`, and every limit from a reading that counts by `check_in`'s own rule. No ticket key, title or pull request number is sent.
 */
import type { ReadWindows } from "../claude-limits/reading.types.ts";
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import type { RetroAnswer, Tally } from "../retro-figures/figures.types.ts";
import { UNKNOWN_REPOSITORY } from "../retro-figures/samples.ts";
import { isCurrentWindow, WINDOW_KEYS } from "../review-limits/limit-rules.ts";
import type { WindowKey } from "../review-limits/limit-rules.types.ts";
import type { MakeSample } from "./figures.types.ts";
import type { Counted, Dated, FlowReads, SkillsRead, WindowsAt } from "./flow-figures.types.ts";

/** A retro answer older than this is not sent: it is worked out at most hourly, so one missed hour is allowed. */
const ANSWER_OLD_AFTER_MS = 2 * 60 * 60_000;

/** The stages the board's own files hold, and those only the code host does, by their names in an answer. */
const OWN_STAGES: ReadonlySet<string> = new Set(["queued", "planning", "building", "waiting on files"]);
const HOST_STAGES: ReadonlySet<string> = new Set(["opened to first review", "last approval to merged"]);

/** The figure whose count is the pull requests merged. */
const MERGED = "opened to merged";

const WINDOW_LABELS: Readonly<Record<WindowKey, string>> = { fiveHour: "five_hour", week: "week" };

/** The figures of "How work flows" of the board on `host` from `reads`. PURE. */
export function flowFigures(host: string, reads: FlowReads): Sample[] {
  const sample: MakeSample = (name, value, labels = {}) => ({ labels: { __name__: name, host, ...labels }, value });
  const own = currentAnswer(reads.own, reads.now);
  const github = currentAnswer(reads.github, reads.now);
  const skills = currentAnswer(reads.skills ?? null, reads.now);
  return [
    ...(skills === null ? [] : skillSamples(sample, skills)),
    ...(own === null ? [] : ownSamples(sample, own, reads.repositories)),
    ...(github === null ? [] : githubSamples(sample, github, reads.repositories)),
    ...allowanceSamples(sample, reads), ...deploySamples(sample, reads),
  ];
}

/** `answer` when it is not too old at `now` to be sent as if it were new. PURE. */
const currentAnswer = <T extends Dated>(answer: T | null, now: number): T | null => (answer === null || now - answer.until > ANSWER_OLD_AFTER_MS ? null : answer);

/** The sessions that used each skill of `rows`, and the units of each of its parts, made with `sample`. PURE. */
function skillSamples(sample: MakeSample, { rows }: SkillsRead): Sample[] {
  return rows.flatMap(({ skill, sessions, parts }) => [
    sample("atomaut_skill_sessions_7d", sessions, { skill }),
    ...Object.entries(parts).map(([part, units]) => sample("atomaut_skill_tokens_7d", Math.round(units), { skill, part })),
  ]);
}

function ownSamples(sample: MakeSample, answer: RetroAnswer, repositories: readonly string[]): Sample[] {
  const sentBack = answer.tallies.filter(({ section }) => section === "sent-back");
  return [...stageSamples(sample, answer, OWN_STAGES), ...pullSamples(sample, "sent_back", { counts: pullsByRepository(sentBack), answer, repositories })];
}

function githubSamples(sample: MakeSample, answer: RetroAnswer, repositories: readonly string[]): Sample[] {
  const failed = answer.tallies.filter(({ section, name }) => section === "queue" && name === "failed_checks");
  return [
    ...stageSamples(sample, answer, HOST_STAGES),
    ...pullSamples(sample, "merged", { counts: mergedByRepository(answer), answer, repositories }),
    ...pullSamples(sample, "failed_checks", { counts: pullsByRepository(failed), answer, repositories }),
  ];
}

/** The median, 9 in 10 and count of each of `stages` in `answer`, by repository, made with `sample`. A median of nothing is not sent. PURE. */
function stageSamples(sample: MakeSample, answer: RetroAnswer, stages: ReadonlySet<string>): Sample[] {
  return answer.time.flatMap(({ repository, figures }) => figures.filter(({ name }) => stages.has(name)).flatMap(({ name, median, p9, count }) => {
    const labels = { repository, stage: name.replaceAll(" ", "_") };
    const shares = [["median", median], ["nine_in_ten", p9]] as const;
    return [
      ...shares.flatMap(([share, ms]) => (ms === null ? [] : [sample("atomaut_stage_seconds", ms / 1000, { ...labels, share })])),
      sample("atomaut_stage_runs", count, labels),
    ];
  }));
}

/** How many pull requests the `time` of an answer says were merged in each repository. PURE. */
function mergedByRepository({ time }: RetroAnswer): Map<string, number> {
  return new Map(time.flatMap(({ repository, figures }) => figures.filter(({ name }) => name === MERGED).map(({ count }) => [repository, count] as const)));
}

/** How many different pull requests (`owner/name#number`) the `tallies` name in each repository. PURE. */
function pullsByRepository(tallies: readonly Tally[]): Map<string, number> {
  const pulls = [...new Set(tallies.flatMap(({ runs }) => runs))];
  const grouped = Map.groupBy(pulls, (pull) => (pull.includes("#") ? pull.slice(0, pull.indexOf("#")) : UNKNOWN_REPOSITORY));
  return new Map(grouped.entries().map(([repository, own]) => [repository, own.length]));
}

/** The `counts` as `result`, made with `sample`; a repository of `repositories` that the `answer` does not mention has 0 when it is whole, and nothing when it is not. PURE. */
function pullSamples(sample: MakeSample, result: string, { counts, answer, repositories }: Counted): Sample[] {
  const named = new Set([...counts.keys(), ...(answer.isWhole ? repositories : [])]);
  return named.values().map((repository) => sample("atomaut_pulls_7d", counts.get(repository) ?? 0, { repository, result })).toArray();
}

/** The use and reset of each window of `claude`'s allowance and of Codex's `limits` that counts `now`, made with `sample`; one that does not is not sent at all. PURE. */
function allowanceSamples(sample: MakeSample, { limits, claude, now }: FlowReads): Sample[] {
  return [...windowSamples(sample, "codex", { windows: codexWindows(limits), now }), ...windowSamples(sample, "claude", { windows: claude ?? {}, now })];
}

/** The windows of Codex's `limits`, each read when the reading was; none when there is no reading. PURE. */
function codexWindows(limits: FlowReads["limits"]): ReadWindows {
  const reading = limits?.limits;
  if (reading?.kind !== "read") return {};
  return { fiveHour: { ...reading.fiveHour, at: reading.at }, week: { ...reading.week, at: reading.at } };
}

function windowSamples(sample: MakeSample, provider: string, { windows, now }: WindowsAt): Sample[] {
  return WINDOW_KEYS.flatMap((key) => {
    const window = windows[key];
    if (window === undefined || !isCurrentWindow(window, now)) return [];
    const labels = { provider, window: WINDOW_LABELS[key] };
    return [sample("atomaut_allowance_used_percent", Math.round(window.usedPercent), labels), sample("atomaut_allowance_resets_at_seconds", window.resetsAt / 1000, labels)];
  });
}

const deploySamples = (sample: MakeSample, { deploy }: FlowReads): Sample[] => (deploy === null ? [] : [sample("atomaut_deployed_at_seconds", deploy.at / 1000, { version: deploy.version })]);
