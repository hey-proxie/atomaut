import type { rows } from "../plugins/rows.ts";

/** The runner that the draft release calls go through. */
export type DraftRun = ReturnType<ReturnType<typeof rows>["runnerWith"]>;

/** The release with this tag, as the draft lookup reads it, or null when there is none. */
export type DraftOf = ReturnType<ReturnType<typeof rows>["draftReleaseOf"]>;

/** The options of publishing a rendered edition: whether a read set that is not main's may be quoted. */
export type PublishOptions = { allowDirty: boolean; };

/** What attaching the PDF to a draft needs: the PDF, its tag and title, the runner, and the existing draft if there is one. */
export type DraftAttachment = { pdf: string; tag: string; title: string; run: DraftRun; exists: DraftOf; };
