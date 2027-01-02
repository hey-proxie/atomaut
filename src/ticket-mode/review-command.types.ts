import type { Reviewer } from "../plugins/contracts/reviewer.types.ts";
import type { Look } from "./reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewerPort, ReviewState } from "./reviewer-port/reviewer-port.ts";
import type { OriginRun } from "./reviewer-port/reviewer-port.types.ts";
import type { ActivationSeams } from "./server/instance.types.ts";

/** What `ticket:review` is activated through: a board's seams, and how a clone is asked for its origin. */
export type ReviewActivationSeams = ActivationSeams & Readonly<{ originRun?: OriginRun }>;

/** The arguments of `ticket:review`: the pull request's address, and the head to review when one is given. */
export type ReviewCommandArguments = { url: string; head: string | undefined };

/** What `ticket:review` answers: the exit code, and the line it prints. */
export type ReviewAnswer = { code: number; out: string };

/** The reviewer `ticket:review` starts, or the refusal that starts none. */
export type ReviewerChoice = { reviewer: Reviewer } | { refusal: string };

/** What `reviewOnDemand` is given: the pull request, the head, the port, and what the pool remembers. */
export type OnDemandGiven = {
  url: string; head?: string; port: ReviewerPort; readState: (url: string) => ReviewState | null;
  started: ReadonlySet<string>;
  record: (label: string, key: string, start: Readonly<{ head: string; unclaimed: string | undefined; look: Look }>) => void;
  now?: () => number;
};

/** What the answer for a posted review is said of. */
export type PostedReviewGiven = { url: string; state: ReviewState | null; at: string; word: string };

/** What the answer for a head already held or already started is said of. */
export type HeldGiven = { url: string; at: string; port: ReviewerPort; started: ReadonlySet<string> };

/** What a start is made of: the pull request, its head, the state read, the port, the recording and the clock. */
export type StartGiven = {
  url: string; at: string; state: ReviewState | null; port: ReviewerPort;
  record: OnDemandGiven["record"];
  now: () => number;
};

/** The options of a test port: whether a reviewer is already live for the head. */
export type PortOptions = { live?: boolean };
