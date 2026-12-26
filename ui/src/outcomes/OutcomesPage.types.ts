import type { OutcomesView } from "../api/types.ts";
import type { Poll } from "../api/use-poll.types.ts";
import type { weekAfter } from "./outcomes-model.ts";

/** The props of the lifecycle of the page: its poll and the connection it is read for. */
export type OutcomesLifecycleProps = Readonly<{ outcomes: Poll<OutcomesView>; connection: string }>;

/** The props of the loaded outcomes: the answer the instance gave. */
export type LoadedProps = Readonly<{ view: OutcomesView }>;

/** The props of the page's heading: the outcomes read, and whether a read is under way. */
export type HeaderProps = Readonly<{ view: OutcomesView | null; loading: boolean }>;

/** The props of the page's title and count. */
export type OutcomesTitleProps = Readonly<{ view: OutcomesView | null; loading: boolean }>;

/** The props of the window navigation: the window, and the week after it when there is one. */
export type WindowNavProps = Readonly<{ view: OutcomesView; after: ReturnType<typeof weekAfter> }>;
