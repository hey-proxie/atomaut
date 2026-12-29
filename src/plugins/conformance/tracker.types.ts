/** Types of the tracker conformance checks. */

import type { TicketSource, TrackerSetup } from "../contracts/tracker.types.ts";
import type { TrackerWriting } from "../contracts/tracker-records.types.ts";
import type { Offering } from "../has-features.types.ts";

/**
 * What the caller has seeded: the key of a ticket the tracker holds, a key it holds none of, a second ticket the write checks may relate to the first, a closed ticket the archive check may archive (contract 1.11), and the key of a team the setup
 * checks may create a state, a label and an epic in (contract 1.14). A tracker cannot be asked offline what it holds, so the caller seeds the state the probe names. The suite writes only to what the probe names, and only through operations the implementation has.
 */
export type TrackerProbe = Readonly<{ known: string; missing: string; other?: string; closed?: string; team?: string }>;

export type Subject = Readonly<{ source: TicketSource; probe: TrackerProbe; writing?: TrackerWriting }>;

/** A subject whose source has the optional features `Feature`, so a check may call each. */
export type FeaturedSubject<Feature extends keyof TicketSource> = Subject & Readonly<{ source: Offering<TicketSource, Feature> }>;

/** A check of optional features, run with a subject whose source has them. */
export type FeatureRun<Feature extends keyof TicketSource> = (subject: FeaturedSubject<Feature>) => unknown;

/** A check with every optional feature it calls, the key the probe must name for it, if any, and the reason a skip gives. */
export type FeatureCheck<Feature extends keyof TicketSource> = Readonly<{ features: readonly Feature[]; seed?: keyof TrackerProbe; reason: string; run: FeatureRun<Feature> }>;

/** A scratch use of a directory the check makes and then removes. */
export type ScratchUse = (directory: string) => Promise<void>;

/** A check of a tracker, run with the subject it is given. */
export type SubjectCheck = (subject: Subject) => unknown;

/** A check of the tracker's writing declaration, run with the writing the tracker declares. */
export type WritingCheck = (writing: TrackerWriting) => void;

/** The text fields a ticket's text read carries, each optional. */
export type TicketTextRead = { description?: unknown; updatedAt?: unknown; priority?: unknown };

/** A key a tracker answers changed tickets with. */
export type ChangedTicketKey = { key: string };

/** An operation of a tracker that answers a promise, called with no argument. */
export type AsyncAttempt = () => Promise<unknown>;

/** The setup check's body: it runs against a team the probe names, with the tracker's setup and source. */
export type SetupCheckRun = (setup: TrackerSetup, team: string, source: TicketSource) => Promise<void>;
