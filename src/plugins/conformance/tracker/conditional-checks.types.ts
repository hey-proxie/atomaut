import type { TicketSource } from "../../contracts/tracker.types.ts";
import type { Offering } from "../../has-features.types.ts";
import type { Subject, TrackerProbe } from "../tracker.types.ts";

/** A subject whose source has the optional features `Feature`, so a check may call each. */
export type FeaturedSubject<Feature extends keyof TicketSource> = Subject & Readonly<{ source: Offering<TicketSource, Feature> }>;

/** A check of optional features, run with a subject whose source has them. */
export type FeatureRun<Feature extends keyof TicketSource> = (subject: FeaturedSubject<Feature>) => unknown;

/** A check with every optional feature it calls, the key the probe must name for it, if any, and the reason a skip gives. */
export type FeatureCheck<Feature extends keyof TicketSource> = Readonly<{ features: readonly Feature[]; seed?: keyof TrackerProbe; reason: string; run: FeatureRun<Feature> }>;

/** An operation of a tracker that answers a promise, called with no argument. */
export type AsyncAttempt = () => Promise<unknown>;
