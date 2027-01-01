/**
 * One competition, from the starting tree's check to its result. Called again with the same record it goes on where it was: an answer that
 * is recorded is not asked again, a program that was lost keeps its share counted, and a result once reached is the result.
 * At most one candidate is ever handed on, because a result names at most one.
 */
import { messageOf } from "../../lib/attempt.ts";
import { answersTo, haltOf } from "./batch.ts";
import { choiceOfBuilds, choiceOfRound, choiceWhenSpent, qualifying, unblocked } from "./choose.ts";
import type { Ask, Batch, Built, CandidateName, Part, Result, Reviewed, RoundAsked, Stage, StageRecord, Unread } from "./competition.types.ts";
import { readRecord, saveRecord, spentUsd } from "./record.ts";
import { contractedBy } from "./review/evidence.ts";
import type { Report } from "./review/review.types.ts";

/** The stage is started once more when it is lost, and not a third time. */
const MAX_STARTS = 2;
/** The builders' part of `maxUsd`. The rest is the reviewers', so builders that keep their cap cannot spend it. */
const BUILDERS_PART = 0.75;
const CANDIDATES: readonly CandidateName[] = ["a", "b"];

/**
 * Runs or resumes the competition of `stage`, and answers its result, which the record keeps.
 * A record that cannot be read starts nothing and is left as it is.
 */
export async function runCompetition(stage: Stage): Promise<Result> {
  const record = opened(stage);
  if ("unread" in record) return haltOf(stage) ?? { kind: "ordinary", reason: record.unread };
  record.result ??= haltOf(stage) ?? (await reachedBy(stage, record));
  await saveRecord(stage.recordPath, record);
  return haltOf(stage) ?? record.result;
}

/** The result of running `stage` on `record`, unless the ticket was removed or the strategy turned off while it ran. */
async function reachedBy(stage: Stage, record: StageRecord): Promise<Result> {
  const result = await resultOf(stage, record);
  return haltOf(stage) ?? result;
}

/** The record at `recordPath`, new at the time `now` gives when none is there, or why it cannot be read. */
function opened({ recordPath, now }: Stage): StageRecord | Unread {
  try {
    return readRecord(recordPath, now());
  } catch (error) {
    return { unread: messageOf(error) };
  }
}

/** Counts this start in `record`, and runs `stage` unless it has already been lost too often. */
async function resultOf(stage: Stage, record: StageRecord): Promise<Result> {
  Object.assign(record, { starts: record.starts + 1 });
  await saveRecord(stage.recordPath, record);
  if (record.starts > MAX_STARTS) return { kind: "ordinary", reason: "the competition was lost twice" };
  if (record.programs.length === 0 && !(await stage.checkStart())) return { kind: "ordinary", reason: "the starting tree fails its own check" };
  return competed(stage, record);
}

/** The two builds of `stage`, kept in `record`, and the reviews when both qualify. */
async function competed(stage: Stage, record: StageRecord): Promise<Result> {
  const { answers, stop, spent } = await answersTo(stage, record, buildBatch(stage));
  if (stop !== undefined) return stop;
  const builds = answers as readonly (Built | undefined)[];
  return choiceOfBuilds(builds, spent) ?? reviewed(stage, record, { builds, standing: qualifying(builds), round: 1 });
}

/**
 * Round after round, until one gives a result. The last round always does.
 * @param stage what runs the competition
 * @param record the competition's record
 * @param asked the builds, the candidates still standing and the round
 * @param asked.builds what the builders answered
 * @param asked.standing the candidates still compared
 * @param asked.round the round, from 1
 */
async function reviewed(stage: Stage, record: StageRecord, { builds, standing, round }: RoundAsked): Promise<Result> {
  const { answers, stop, spent } = await answersTo(stage, record, reviewBatch(stage, record, { builds, standing, round }));
  if (stop !== undefined) return stop;
  const reviews = (answers as readonly (Reviewed | undefined)[]).filter((review) => review !== undefined);
  const left = unblocked(standing, reviews, contractedBy(reportsIn(record, round), stage.limits.reviewers));
  if (spent !== undefined) return choiceWhenSpent(left, spent);
  const isLast = round >= stage.limits.maxReviewRounds;
  return choiceOfRound({ standing: left, reviews, isLast }, builds) ?? reviewed(stage, record, { builds, standing: left, round: round + 1 });
}

/** Both builders, who share what is left of their part of `maxUsd` evenly; `build` starts one, and `signal` removes it. */
function buildBatch({ limits: { maxUsd }, build, cancelled: signal }: Stage): Batch {
  const asks = CANDIDATES.map((candidate): Ask => ({ key: `build-${candidate}`, start: (shareUsd) => build({ candidate, shareUsd, signal }) }));
  return { asks, shareOf: (record, toStart) => leftOf(record, { prefix: "build", partUsd: maxUsd * BUILDERS_PART, maxUsd }) / toStart };
}

/**
 * One round's reviewers. Each gets an even share of what is left for every review still to come, and from the second round the findings of the rounds before.
 * @param stage what runs the competition
 * @param stage.limits the competition's limits
 * @param stage.limits.maxUsd the whole cap
 * @param stage.limits.reviewers how many review each round
 * @param stage.limits.maxReviewRounds the most rounds
 * @param stage.review what asks one reviewer
 * @param stage.cancelled the ticket's removal
 * @param record the competition's record
 * @param asked the round and the candidates it compares
 * @param asked.standing the candidates still compared
 * @param asked.round the round, from 1
 */
function reviewBatch({ limits: { maxUsd, reviewers, maxReviewRounds }, review, cancelled: signal }: Stage, record: StageRecord, { standing, round }: RoundAsked): Batch {
  const candidates = standing.map(({ name }) => name);
  const earlier = reportsIn(record, round - 1).flatMap(({ findings }) => findings);
  const asks = Array.from({ length: reviewers }, (_, at): Ask => ({ key: `review-${round}-${at + 1}`, start: (shareUsd) => review({ round, reviewer: at + 1, candidates, earlier, shareUsd, signal }) }));
  const later = reviewers * (maxReviewRounds - round);
  return { asks, shareOf: (record, toStart) => leftOf(record, { prefix: "review", partUsd: maxUsd * (1 - BUILDERS_PART), maxUsd }) / (toStart + later) };
}

/** The findings each reviewer reported in the rounds up to `last`, as the record's `programs` hold them, in the order of the rounds and reviewers. */
function reportsIn({ programs }: StageRecord, last: number): Report[] {
  const ended = programs.flatMap(({ key, end }) => {
    const [part, round, reviewer] = key.split("-", 3);
    if (end === null || part !== "review" || Number(round) > last) return [];
    return { round: Number(round), reviewer: Number(reviewer), findings: (end.answer as Reviewed).findings ?? [] };
  });
  return ended.toSorted((one, other) => one.round - other.round || one.reviewer - other.reviewer);
}

/** What is left in `record` of a part (`prefix`, `partUsd`) of the cap, and never more than is left of the whole cap, `maxUsd`. */
function leftOf(record: StageRecord, { prefix, partUsd, maxUsd }: Part): number {
  return Math.min(partUsd - spentUsd(record, prefix), maxUsd - spentUsd(record, ""));
}
