import type { PullFeedback } from "../../plugins/contracts/code-host.ts";

/** A pull request's URL with what the watch read of it. */
export type UrlRead = { url: string; read: PullFeedback };

/** A call of a host's method, with any arguments, that resolves to an answer. */
export type HostCall = (...arguments_: unknown[]) => Promise<unknown>;
