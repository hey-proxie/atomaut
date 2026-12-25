/** The publish block of a machine's settings: the run it posts with. */
export type PublishBlock = { run: string };

/** What `/api/config` answers about publishing: whether it is on, the publisher's state and the reviewer's. */
export type PublishConfig = { publish: boolean; publisher: string; reviewer: string };

/** What `/api/queue` answers about when a run is publishable. */
export type PublishWhenView = { publishWhen: string };

/** The publish run of the queue, as the page reads it: its phase, and the workspace and pane it runs in once it has them. */
export type PublishRunView = { phase: string; workspace?: string; pane?: string };

/** What `/api/queue` answers about the publish run. */
export type PublishQueueView = { publish: PublishRunView };
