/**
 * Whether this machine's reviewer is on: `on` when a reviewer plugin is active (and starts here, or only waits for drafts to be marked ready); `off-required` when reviews are required and
 * there is none (no plugin, a disabled one, or one that refuses to start here); `none` when it is not required and there is none, and nothing extra is shown anywhere.
 * `none` is the absence of an enabled plugin. Off where reviews are required is a warning (a banner, and each open pull request waiting on it), and off where they are not is nothing, since people review there.
 */
export type ReviewerState = "on" | "off-required" | "none";

/**
 * Whether this machine publishes: `on`, `off` when a publisher plugin is installed and disabled, or `none` when it names none.
 * A disabled publisher hides the Publish buttons and says publishing off on a run that is ready to merge; a machine with none shows nothing extra.
 */
export type PublisherState = "on" | "off" | "none";
