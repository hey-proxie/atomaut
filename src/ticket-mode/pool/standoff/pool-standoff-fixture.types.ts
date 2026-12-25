import type { FakePull } from "../../../plugins/fakes/code-host.ts";
import type { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import type { createFakeReviewer } from "../../../plugins/fakes/reviewer.ts";
import type { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import type { Pool } from "../pool.ts";
import type { poolFixture } from "../pool-fixture.ts";
import type { VerdictRef } from "./index.types.ts";

/** The options a stand-off run of the fixture is built with. */
export type StandoffFixtureOptions = Readonly<{ login?: string; plan?: string; held?: boolean; rounds?: number; descriptions?: Readonly<Record<string, string>>; tickets?: Record<string, unknown>; tracker?: ReturnType<typeof createFakeTracker>; first?: FirstReview; pullBody?: string }>;

/** The reviewer's first review of a pull request: its state and its body. */
export type FirstReview = Readonly<{ state: string; body: string }>;

/** The pool fixture a stand-off run is built on. */
export type Fixture = ReturnType<typeof poolFixture>;

/** The fake code host of a stand-off run. */
export type Host = ReturnType<typeof createFakeCodeHost>;

/** The fake reviewer of a stand-off run. */
export type Reviewer = ReturnType<typeof createFakeReviewer>;

/** The fake tracker of a stand-off run. */
export type Tracker = ReturnType<typeof createFakeTracker>;

/** What a stand-off run is seeded with before its run is finished. */
export type StandoffSeed = Readonly<{ plan?: string; held: boolean; rounds: number; descriptions: Readonly<Record<string, string>>; tickets: Record<string, unknown>; tracker?: Tracker; pullBody: string; login: string }>;

/** Whether the finished run holds its outcome, and how many rounds it ran. */
export type FinishedRound = Readonly<{ held: boolean; rounds: number }>;

/** What the first review of a pull request is given from: the fixture, the fakes, the pull request and the review. */
export type FirstReviewGiven = { fixture: Fixture; host: Host; reviewer: Reviewer; url: string; first: FirstReview; login: string };

/** The pull request and the verdict reference of a first review. */
export type FirstReviewed = { pull: FakePull; ref: VerdictRef };

/** The first review posted on a pull request, with the reviewer's account. */
export type PostedFirstReview = { host: Host; url: string; login: string; first: FirstReview };

/** What the re-review handles of a stand-off run are made from. */
export type RereviewHandlesGiven = { fixture: Fixture; pool: Pool; host: Host; url: string; ref: VerdictRef; reviewer: Reviewer; tracker: Tracker | undefined };
