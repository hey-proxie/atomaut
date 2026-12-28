import type { ReactNode } from "react";

import type { PollView } from "../api/use-poll.types.ts";

/** What `Lifecycle` needs of the polling hook's result: its state, the last good data, the last refusal, and how to read again. */
export type LifecycleView<T> = PollView<T> & Readonly<{ refresh: () => void }>;

/** The props of a page's lifecycle: its view, its layouts, the connection, and how it draws the data. */
export type LifecycleProps<T> = Readonly<{
  view: LifecycleView<T>;
  /** The page's loading layout. */
  skeleton: ReactNode;
  /** The page's empty panel, drawn when the read came back with nothing. */
  empty: ReactNode;
  /** What the unreachable frame names: the SSH connection the read is for. */
  connection: string;
  /** Present for the pages whose boards have a Dismiss on the error banner. */
  onDismiss?: () => void;
  /** The page, drawn from the data. After a failure it is the last good data, beneath the banner; before any success there is none and it is not drawn. */
  children: (data: T) => ReactNode;
}>;

/** The arguments of the error page: the view, the Dismiss handler, and the last good data. */
export type ErrorPageArguments<T> = Readonly<{ view: LifecycleView<T>; onDismiss?: () => void; lastGood: () => ReactNode }>;

/** The arguments of the reconnecting page: the view, the loading layout, and the last good data. */
export type ReconnectingPageArguments<T> = Readonly<{ view: LifecycleView<T>; skeleton: ReactNode; lastGood: () => ReactNode }>;

/** The arguments of the unreachable page: the view, the connection's name, and the last good data. */
export type UnreachablePageArguments<T> = Readonly<{ view: LifecycleView<T>; connection: string; lastGood: () => ReactNode }>;

/** A lifecycle view in a test, which also counts how often Retry was pressed. */
export type TestLifecycleView<T> = LifecycleView<T> & Readonly<{ refreshed: () => number }>;

/** The extra props a test gives the lifecycle: an optional Dismiss handler. */
export type TestLifecycleExtra = Readonly<{ onDismiss?: () => void }>;
