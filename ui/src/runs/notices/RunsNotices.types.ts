import type { ConfigView, QueueView } from "../../api/types.ts";

/** The props of the Runs page notices: the queue they read, the machine's reviewer state, and the time the waits are counted to. */
export type RunsNoticesProps = Readonly<{ queue: Pick<QueueView, "held" | "claimWarning" | "entries">; reviewer: ConfigView["reviewer"] | undefined; now: number }>;

/** The props of the wait banners: the queue's entries and the time the waits are counted to. */
export type WaitBannersProps = Readonly<{ entries: QueueView["entries"]; now: number }>;
