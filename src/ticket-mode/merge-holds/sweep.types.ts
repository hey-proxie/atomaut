import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { AskHold } from "./ask.types.ts";

/** A board whose code host can hold a pull request from its merge queue. */
export type HoldingContext = PoolContext & Readonly<{ codeHost: Offering<CodeHost, "holdFromQueue"> }>;

/** One of the two things the code host is asked of a hold: whether it is to be `on`, and `what` a refusal says could not be done. */
export type Ask = Readonly<{ on: boolean; what: string }>;

/** The ask that holds a pull request, and the head the pull request is read at. */
export type AskRead = Readonly<{ ask: AskHold; head: string }>;
