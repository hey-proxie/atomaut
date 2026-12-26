import type { deliver as settlingDeliver } from "../wake/fyi-queue.ts";
import type { AccountLimit, AccountLimits } from "./account-limit-record.types.ts";

/** One line per entering or leaving: the record the chairman's line is written from. */
export type LimitEvent = { kind: "enter" | "leave"; account: string; at: number; limitedUntil: number; seenOn: string; text: string; line: string; };

/** Receives one line that is said. */
export type LineSay = (line: string) => void;

/** What one tick is given: what it says, and the state directory and home directory it reads and writes. */
export type AccountLimitTick = { say: LineSay; dir?: string; account?: string; };

/** The options of the transition: the instant it is judged at, and the account it is judged for. */
export type NextLimitOptions = { now: number; account?: string; };

/** The result of the transition: the record to hold, and the entering or leaving lines said about it. */
export type LimitStep = { next: AccountLimit | undefined; events: LimitEvent[]; };

/** What a tick writes: the record file, the whole record it holds, the account, and the pause to hold for that account. */
export type AccountLimitWrite = { path: string; limits: AccountLimits | null; account: string; next: AccountLimit | undefined; };

/** The arguments of the settling `deliver` the tests call, as its parameters give them. */
export type DeliverParameters = Parameters<typeof settlingDeliver>;

/** The request a test makes of `deliver`: the orders, the agents and the roster, and the dependencies it is given. */
export type DeliverRequest = {
  orders: DeliverParameters[0];
  agents: DeliverParameters[1]["agents"];
  roster: DeliverParameters[1]["roster"];
  deps: DeliverParameters[2];
};

/** The body a test runs with a fresh state directory, given that directory's path. */
export type StateDirectoryBody = (directory: string) => void;

/** The cause of an order that a test's `serve` is asked for: its cause key. */
export type OrderCause = { causeKey: string; };

/** The options of a fake seat's herdr: whether its `send-keys` is refused. */
export type SeatHerdrOptions = { refuseKeys?: boolean; };

/** The body a test runs with a fake `herdr` on PATH. */
export type FakeHerdrBody<T> = () => T;

/** What a fake `herdr` run gives back: the body's result, and the calls the fake logged. */
export type FakeHerdrResult<T> = { result: T; calls: string[]; };

/** The files and environment a fake `herdr` is installed with. */
export type FakeHerdrInstall = { bin: string; log: string; pane: string; home: string; };
