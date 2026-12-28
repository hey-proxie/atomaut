// @ts-check

import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { ReviewerPort } from "../../reviewer-port/reviewer-port.ts";
import type { Git } from "../../worktree-ready/index.types.ts";
import type { Clock } from "../index.types.ts";
import type { createPool } from "../pool.ts";
import type { Described } from "./pull-feedback-fixture.test.support.types.ts";
import type { World } from "./run-setup-fixture.types.ts";

/** The parts of a commit a fixture writes: the file, what it holds after the commit, and the message. */
export type CommitGiven = { file: string; text: string; message: string };

/** Wraps the stand-in's `git`, to act as the pool asks it something. */
export type GitWrap = (git: Git) => Git;

/** Makes a copy of a repository in a folder of the given prefix: its root, its origin and its clone. */
export type CopiedRepository = (prefix: string) => { root: string; origin: string; clone: string };

/** The options a run of the reviewer fixtures is approved with: its tickets, and what it is given. */
export type ApprovedRunGiven = { tickets?: Record<string, unknown>; transcript?: boolean; gh?: World; reviewerPort?: ReviewerPort; tracker?: TicketSource; now?: Clock };

/** The options a run of the reviewer fixtures is readied with: its tickets, and what it is given. */
export type ReadyRunGiven = { tickets?: Record<string, unknown>; reviewerPort?: ReviewerPort; now?: Clock };

/** A pull request as the fake code host describes it, by its url. */
export type DescribedOf = (url: string) => Described | undefined;

/** Whether a pull request is held, given its feedback when a read asks for it. */
export type HoldOf = (url: string, feedback?: Partial<PullFeedback>) => boolean;

/** What `ghFor` holds a pull request by: the pull request at a url as it is described, and the hold that seeds it. */
export type Holds = { described: DescribedOf; isHeld: HoldOf };

/** The options of a finished round: the pool, the herdr statuses, and the ticket folder the worker writes into. */
export type FinishRoundGiven = { pool: ReturnType<typeof createPool>; status: Map<string, string>; dir: string };

/** A step a test runs for one ticket key. */
export type KeyStep = (key: string) => void;
