/** The props of the board's bar for the ticked runs: how many are ticked, whether the post is out, whether Publish waits, and what Clear and Publish do. */
export type PublishBarProps = Readonly<{ count: number; busy: boolean; disabled: boolean; onClear: () => void; onPublish: () => void }>;
