import type { ReleasesHolding } from "../../contracts/code-host-releases.types.ts";

/**
 * What the fake holds of the releases of repositories (contract 5.11), and what a test sets: by repository (`owner/name`), whether it publishes releases and the commits they hold, or null for one that cannot be asked about. A repository it was not given but holds publishes none; any other cannot be asked about, and is null.
 */
export type FakeReleases = { releases: Map<string, Pick<ReleasesHolding, "publishes" | "held"> | null> };
