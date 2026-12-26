import type { CanaryOptions } from "./org-health/canary-options.types.ts";
import type { CanarySample, CanaryState, FlagRecord } from "./org-health/fleet-build-readings.ts";
import type { ClaimRefusal } from "./org-health/claim-and-tick-readings.types.ts";
import type { ReleaseRuns } from "./org-health/release-run-readings.types.ts";

/** What a tick read: each is `null` when that read was refused or not made, which a sample records as unread. `unarmed` are the numbers of the green, approved pull requests not in the queue. */
export type CanaryFacts = {
  claimRefusals: ClaimRefusal[] | null; unread: string[] | null; deferredWakes: number | null; unarmed: number[] | null; releaseRuns: ReleaseRuns | null;
  /** agent-org#1648: the numbers of the red, chairman-opened pull requests no order reaches; `null` (or absent) when unread. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  ownerless?: number[] | null;
  /** agent-org#1666: the times (epoch ms) of the account's authoring calls in the ledgers (`accountAuthoringTimes`); `null` (or absent) when unread. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  authorFallbacks?: number[] | null;
  /** agent-org#1647: the removal times (epoch ms) of the queue ejections that stayed the owner's although the install failed on the network; `null` (or absent) when the arming read was refused. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  ejectedNetwork?: number[] | null;
  /** agent-org#1649: the times the verdicts an outside reviewer wrote and that are not on their pull request were first written; absent or `null` is unread */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  verdictUndelivered?: number[] | null;
  /** agent-org#1649: the numbers of the conflicting pull requests whose owner is idle this tick; absent or `null` is unread */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  conflictingIdle?: number[] | null;
  /** agent-org#1667: the numbers of the same-repository pull requests with a `session:` label that are classed OUTSIDE this tick (`sessionPrOutsideNow`); absent or `null` is unread */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  sessionPrOutside?: number[] | null;
  /** a11ign#5681: the board offers the tick made (`boardTruthOfferCount`); absent or `null` is unread, which is unknown and never zero */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  boardTruthOffers?: number | null;
};

/** One thing that keeps an order from its holder: a hold, deferral, shelving, grouping or a hold label. `order` is the one that was kept back, when the suppressor still has it. */
export type Suppression = { key: string, kind: "hold" | "deferral" | "shelving" | "grouping" | "hold-label", holder: string, reason: string, order: Record<string, any> | null, claimedRow: number | null };

/** The tick's ports: file reads and writes, the incident filer and a way to say something. Each is replaced by a table in a test. */
export type CanaryIo = { read: (path: string) => string | null; write: (path: string, text: string) => void; fileIncident: (title: string, body: string) => string; log: (line: string) => void };

/** The seams of the real tick's ports: the incident filer, and the line writer when one is given. */
export type RealCanaryIoSeams = { fileIncident: CanaryIo["fileIncident"]; log?: CanaryIo["log"]; };

/** A flag turned on or off, and the signals it watches. */
export type MachineryFlagChange = { name: string; on: boolean; signals?: readonly string[]; };

/** The input of `machineryCanaryTick`: the instant, what was read, what is suppressed, the state directory, the options and the ports. */
export type MachineryCanaryInput = {
  now: number; facts: CanaryFacts; suppressed?: Suppression[]; dir: string; options: CanaryOptions; io: CanaryIo;
};

/** A flag's name, its record and the ports its incident is filed through. */
export type FiledIncidentInput = { name: string; record: FlagRecord; io: CanaryIo; };

/** The flags of a canary state, and the ports their incidents are filed through. */
export type FiledIncidentsInput = { flags: CanaryState["flags"]; io: CanaryIo; };

/** A flag's name and its record. */
export type NamedFlagRecord = { name: string; record: FlagRecord; };

/** The flags and the instant the canary's orders are read at. */
export type CanaryOrdersInput = { flags: Record<string, FlagRecord>; now: number; };

/** The input of one tick's advance: the state the tick starts with, what it read, and when. */
export type AdvanceInput = { state: CanaryState; facts: CanaryFacts; now: number; options: CanaryOptions; held: boolean; };

/** The input of evaluating one flag against the samples. */
export type EvaluateFlagInput = { record: FlagRecord; samples: CanarySample[]; now: number; options: CanaryOptions; };

/** The input of reading one signal before and after its hour. */
export type SignalReadingInput = { signal: string; samples: CanarySample[]; onAt: number; now: number; options: CanaryOptions; };

/** The count of a signal over a window, and the span of that window the samples actually cover. */
export type WindowSum = { sum: number; coveredMs: number; };

/** The input of judging a signal against its baseline. */
export type BaselineReadingInput = { signal: string; samples: CanarySample[]; onAt: number; now: number; options: CanaryOptions; windowMs: number; before: WindowSum; after: WindowSum; };

/** The input of a signal's baseline: the day's samples are read over `BASELINE_MS` before `onAt`. */
export type BaselineInput = { samples: CanarySample[]; signal: string; onAt: number; windowMs: number; perWindow: number; };

/** A signal's baseline: the day's hourly mean per window when it was read, and the higher of that and the hour. */
export type SignalBaseline = { dayPerWindow: number | null; baseline: number; };

/** The input of judging a signal against its bar, with the line that says what the hour before was. */
export type JudgedReadingInput = { signal: string; after: WindowSum; now: number; onAt: number; windowMs: number; options: CanaryOptions; perWindow: number; baseline: number; hour: string; };

/** The input of the hour-before line of a signal's reading. */
export type HourTextInput = { perWindow: number; dayPerWindow: number | null; isNew: boolean; coveredMs: number; };

/** The values one tick samples, and the clocks they are kept on. */
export type MachineryValues = { values: Record<string, number | null>; memo: Record<string, number>; };

/** The input of `machineryValues`: what was read, the span the sample covers, and the clocks the state holds. */
export type MachineryValuesInput = { facts: CanaryFacts; since: number; now: number; memo: Record<string, number>; };

/** One clock family as the tick reads it: the clock of each number it names, and how many have stood long enough. */
export type ClockFamily = { seen: Record<string, number>; aged: number | null; };

/** The clock families of one tick: the memo they keep, and each family. */
export type ClockFamilies = { memo: Record<string, number>; unarmed: ClockFamily; ownerless: ClockFamily; conflict: ClockFamily; outside: ClockFamily; };

/** The input of reading the clock families. */
export type ClockFamiliesInput = { facts: CanaryFacts; now: number; memo: Record<string, number>; };

/** The inputs the value families read: what was read, the span of the sample, the instant and the clocks. */
export type ValueInputs = { facts: CanaryFacts; since: number; now: number; clocks: ClockFamilies; };

/** The input of counting the failed release runs in a span. */
export type FailedRunCountInput = { releaseRuns: ReleaseRuns | null; since: number; now: number; };

/** The input of one clock family: its numbers, its memo prefix and how long an entry must have stood. */
export type ClockFamilyInput = { numbers: number[] | null; prefix: string; memo: Record<string, number>; now: number; minutes: number; };

/** The incident of a canary flag: its title and its body. */
export type CanaryIncidentText = { title: string; body: string; };

/** The input of releasing suppressions that have no claimed row working their reason. */
export type ExpireSuppressionsInput = { suppressed: Suppression[]; memo: Record<string, number>; now: number; minutes: number; };

/** What expiring the suppressions leaves: the orders released to the tick, and the clocks to keep. */
export type ExpiredSuppressions = { released: Record<string, any>[]; memo: Record<string, number>; };
