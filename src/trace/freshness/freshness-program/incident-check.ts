/**
 * One check of the store after an ingest, and the incident it raises.
 *
 * THE CLOCK IS READ BEFORE THE INGEST (a11ign/agent-org#1091, see `ingestThenCheck`): the ingest held a message back against ITS start, so the check judges "owed" against that same reading.
 *
 * ONE INCIDENT PER EPISODE. An episode OPENS the first run the store is stale and ENDS only when a `turn` is inside the window again: a run that finds the store old and nobody
 * working changes nothing, so an outage that spans a quiet hour is one incident and not two. Each of the two effects (the comment on the standing row, the order to the owning seat)
 * is remembered separately and a REFUSED one is tried again next run, so a failed `gh` neither loses the incident nor sends the order twice.
 */
import { episodeFileFor, isLanded, NO_EPISODE, readEpisode, writeEpisode } from "../episode-record.ts";
import type { Episode } from "../episode-record.types.ts";
import { INCIDENT_ROW, OWNER_SEAT } from "../freshness-effects.ts";
import { incidentComment, incidentOrder, STALE_AFTER_MS } from "../freshness-reading.ts";
import type { Freshness } from "../freshness-reading.types.ts";
import type { CheckInput, CheckResult, IncidentEffectsInput, IncidentEffectsResult, IngestThenCheckInput, IngestThenCheckResult } from "./incident-check.types.ts";
import { storeFreshness } from "./store-freshness.ts";

/**
 * ONE RUN OF THE UNIT: the clock is read ONCE, BEFORE the ingest, and that reading is the `now` of `storeFreshness` (a11ign/agent-org#1091). The ingest
 * holds a message back against the clock it started on, so a message is "owed a turn" only if it was `OWED_AFTER_MS` old at THAT reading. A `now` taken after the ingest returns is later by
 * what the ingest took, and a message that was held back by design (4:58 old at the start) is 5:18 old at the check and is counted as owed: a false STALE for a session that spoke once after
 * a quiet spell, whose worst-case turn latency (the hold-back plus the five-minute timer) is already the whole ten-minute window. The reading is therefore as of the ingest's start; an
 * ingest that runs long makes it older, and the next run, five minutes on, reads again. `clock` and `ingest` are injected so a test can move time during the ingest.
 * @param options what the ingest and its check read and write
 * @param options.storePath the store the ingest writes
 * @param options.roots the roots the transcripts live under
 * @param options.effects what the incident does
 * @param options.ingest the ingest to run
 * @param options.clock the clock the reading is taken from
 */
export async function ingestThenCheck<Ingested>({ storePath, roots, effects, ingest, clock = Date.now }: IngestThenCheckInput<Ingested>): Promise<IngestThenCheckResult<Ingested>> {
  const now = clock();
  const ingested = ingest();
  const { reading, raised } = await checkAndRaise({ storePath, now, roots, effects });
  return { reading, raised, ingested };
}

/**
 * ONE CHECK: the episode this reading leaves, written BEFORE the effects (a run killed between the two raises it again, and does not lose it), then each effect that has not landed,
 * then the episode with what landed. `raised` names the effects sent this run. A `deferral` is said in the incident.
 * @param options what the check reads and writes
 * @param options.storePath the store the episode belongs to
 * @param options.now the time of the reading, in milliseconds
 * @param options.roots the roots the transcripts live under
 * @param options.effects what the incident does
 * @param options.deferral the ingest put off, when it was
 */
export async function checkAndRaise({ storePath, now, roots, effects, deferral }: CheckInput): Promise<CheckResult> {
  const reading = storeFreshness({ storePath, now, roots });
  const path = episodeFileFor(storePath);
  const episode = advance(readEpisode(path, effects.log), reading, now);
  writeEpisode(path, episode);
  if (!episode.open || episode.since === null) return { reading, episode, raised: [] };
  const sent = await sendIncidentEffects({ reading, episode, since: episode.since, deferral, effects });
  const after = { ...episode, commented: sent.commented, ordered: sent.ordered };
  writeEpisode(path, after);
  return { reading, episode: after, raised: sent.raised };
}

async function sendIncidentEffects({ reading, episode, since, deferral, effects }: IncidentEffectsInput): Promise<IncidentEffectsResult> {
  const raised: string[] = [];
  const commented = episode.commented || await isLanded(`comment on #${INCIDENT_ROW}`, () => effects.comment(incidentComment(reading, since, deferral)), effects.log);
  if (commented && !episode.commented) raised.push("comment");
  const ordered = episode.ordered || await isLanded(`order to ${OWNER_SEAT}`, () => effects.order(incidentOrder(reading, since, deferral)), effects.log);
  if (ordered && !episode.ordered) raised.push("order");
  return { commented, ordered, raised };
}

/**
 * PURE. The episode after this reading. A stale store (an owed message with no turn) opens one, once: an open episode stays as it is, `since` and the effects already sent included.
 * A store that is not stale and has a turn inside the window ends it. Otherwise the reading changes nothing: a quiet store with no owed message is neither an incident nor its end.
 * @param previous the episode before this reading
 * @param reading the freshness of the store
 * @param now the time of the reading, in milliseconds
 */
export function advance(previous: Episode, reading: Freshness, now: number): Episode {
  if (reading.stale) return previous.open ? previous : { open: true, since: now, commented: false, ordered: false };
  if (reading.ageMs !== null && reading.ageMs <= STALE_AFTER_MS) return NO_EPISODE;
  return previous;
}
