// @ts-check
import type { ObserveFacts, Watch, WindowedSpec } from "../watch-model.types.ts";

/** The `release-assets` spec of a check. */
export type ReleaseAssetsSpec = Extract<WindowedSpec, { kind: "release-assets" }>;

/** What a release-assets step judges: its spec, the watch of the check, what the readers read and the clock. */
export type ReleaseStep = Readonly<{ spec: ReleaseAssetsSpec; watch: Watch; facts: ObserveFacts; now: number }>;
