import type { UntypedFixture } from "./index.types.ts";

/** What the tag reader is given: the clones, and the release rows the fake host answers with. */
export type ReadTagsInput = { clones: UntypedFixture; rows?: UntypedFixture[] };

/** A release as the tag reader places it: its id and the commit it resolves to, `null` when none. */
export type PlacedRelease = { id: string; commit: string | null };
