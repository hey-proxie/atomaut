import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { DecisionRecorder } from "../decisions/decision-route.types.ts";
import type { ClosingPull } from "./pull-close-decision.types.ts";
import type { ReviewByHand } from "./pull-review-route.types.ts";

/**
 * What the routes read and write through: the tracker's source, the board's clock, its code host, the repositories (`owner/name`) a bare `repo#n` is resolved against, and the pool's review by hand (HEY-5), absent on a board whose pool reviews nothing. `stateDir` is the board's state directory, where the paperwork holds are read (HEY-393). The routes read and close through the board's code host, never a `gh` of their own: every call is the workers' GitHub App identity, never a person's login.
 */
export type PullRouteDependencies = Readonly<{ source: TicketSource; now: () => number; codeHost: CodeHost; repositories: () => Promise<readonly string[]>; review?: ReviewByHand; stateDir?: string; recorded?: DecisionRecorder }>;

/** A route's request body, as parsed. */
export type Body = Readonly<Record<string, unknown>>;

/** What a route answers: its status, and its JSON body. */
export type Answer = [number, unknown];

/** A pull request a reference names: its address, repository and number, and `owner/repo#n`, the way an answer names it. */
export type PullRef = ClosingPull & Readonly<{ short: string }>;

/** What a reference resolves to: the pull request it names, or why it names none. */
export type PullResolution = Readonly<{ pull: PullRef }> | Readonly<{ error: string }>;

/** The body of a route's error answer. */
export type ErrorBody = { error: string };

/** The heading a recorded decision answers with. */
export type HeadingField = { heading: string };
