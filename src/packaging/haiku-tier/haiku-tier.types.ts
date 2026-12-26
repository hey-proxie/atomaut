import type { TierProfile } from "../../worker-profile.ts";

/** One closed row of a fixture: its number, whether it carries the Haiku label, when it closed, and what it did (rejections, compactions, bulk or oversize turns, a merge). */
export type Fixture = { number: number; haiku: boolean; closedAt: number; rejections?: number; compactions?: number; bulk?: boolean; oversize?: boolean; merged?: boolean };

/** The launch profile a row got (`null`: the ordinary one) and the log lines written while deciding. */
export type TieredResult = { profile: TierProfile | null; logs: string[] };

/** Which kind of rows a fixture builds: the Haiku-labelled ones, or the others. */
export type FixtureGroup = { haiku: boolean };

/** Changes the fixture row at `index` from its default. */
export type FixtureTweak = (index: number) => Partial<Fixture>;
