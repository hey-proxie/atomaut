import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { FakePull } from "../../plugins/fakes/code-host.ts";

/** One open pull request of a finished run: its address and the run's ticket. */
export type Held = Readonly<{ url: string; key: string }>;

/** A pull request read: what is held of it, its review state and the time now. */
export type Looked = Held & Readonly<{ state: ReviewState; now: number }>;

/** One check event of a pull request's state, as the host lists it: its kind and its time. */
export type CheckEventRead = Readonly<{ event?: unknown; at?: unknown }>;

/** The options of a test board: the fields laid on its pull request, its view, and its completion time, or none. */
export type BoardOver = Readonly<{ pull?: Partial<FakePull>; view?: Record<string, unknown>; completed?: number; withoutCompletion?: boolean }>;
