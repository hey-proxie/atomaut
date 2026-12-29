/** Any operation the fake rows wrap: called with whatever arguments it takes, and answering whatever it answers. */
export type AnyOperation = (...arguments_: unknown[]) => unknown;

/** The labels of a node of a window read: a list of them, as the fake states a pull request's, or a connection of nodes, as it states a row's. */
export type WindowLabels = { labels?: { name: string }[] | { nodes: { name: string }[] } };

/** An operation of the fake by what it takes and answers, as the refusal wrapper wraps it. */
export type Operation<Given extends unknown[], Answer> = (...given: Given) => Answer;
