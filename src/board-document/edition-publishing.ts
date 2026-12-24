/**
 * Where the edition goes once it is rendered: its Discussion, its draft release, and the stamp a read set that is not main's must carry.
 */
import { readSetIsNotMain, REPO } from "../board/board-data.ts";
import { editionDay, publishEdition } from "../board/board-discussion.ts";
import { rows } from "../plugins/rows.ts";

type DraftRun = ReturnType<ReturnType<typeof rows>["runnerWith"]>;
type DraftOf = ReturnType<ReturnType<typeof rows>["draftReleaseOf"]>;

/**
 * THE SAME REFUSAL AS THE GITHUB EDITION, for every copy that reaches the board. A published document is
 * harder to retract than a comment, so the read set must be `main`'s or nothing is published.
 * @param md the rendered document
 * @param opts the options
 * @param opts.allowDirty whether a read set that is not main's may be quoted
 * @returns the document, stamped with the fact when a read set that is not `main`'s was allowed
 */
export function stampedForPublishing(md: string, { allowDirty }: { allowDirty: boolean; }): string {
  const dirt = readSetIsNotMain();
  if (dirt && !allowDirty) {
    refuseDirtyReadSet(dirt);
  }
  return dirt ? dirtStamp(md) : md;
}

/**
 * REFUSES a read set that is not main's, and exits 3.
 * @param dirt the files that are not main's
 */
function refuseDirtyReadSet(dirt: string): never {
  console.error("REFUSING to render: the files this document reads out of the working tree are not "
    + "`main`'s, so the edition would carry something nobody has reviewed.\n\n" + dirt
    + "\n\nNothing was written. Commit and merge the read set, or pass --allow-dirty-read-set, which "
    + "renders and stamps the document with the fact.");
  process.exit(3);
}

/**
 * @param md the rendered document
 */
function dirtStamp(md: string) {
  return md + "\n\n---\n\n*Rendered with `--allow-dirty-read-set`: the files this edition reads out of the "
    + "working tree are not `main`'s, so the gate line and the fleet-hours line may quote something "
    + "unreviewed. Stated here rather than left for a reader to discover.*";
}

/**
 * THE EDITION ITSELF (#1290). A refusal exits 6, a code of its own, so a failed run's status says which step
 * refused before anyone opens the log.
 * @param md the edition's Markdown
 */
export function publishDiscussion(md: string) {
  try {
    const { url, action } = publishEdition({ day: editionDay(), body: md });
    process.stdout.write(`${url} (${action})\n`);
  } catch (error) {
    console.error(String((error as Error)?.message ?? error));
    process.exit(6);
  }
}

const DRAFT_NOTES = "The daily board document. Generated from GitHub and git; every figure carries its "
  + "source, and anything unmeasured says so rather than being estimated. The GitHub issue edition is "
  + "the data trail.";

/**
 * Deliver the PDF as an asset on a DRAFT GitHub Release, which is one click from the Releases tab.
 *
 * A draft release was chosen over attaching to the report issue because GitHub's API cannot attach a file
 * to an issue comment at all -- that is a web-UI drag-and-drop, so a daily automated attachment is
 * impossible, not merely awkward.
 *
 * THE TAG IS NAMESPACED `board/<date>` AND THE RELEASE STAYS A DRAFT, both deliberately. A draft creates
 * no git tag until it is published, so nothing here can be mistaken for a product version or picked up by
 * the changesets machinery -- which matters in a repo whose first npm publish has not happened yet and
 * whose release workflow reads tags.
 * It refuses to replace the asset of a published release, because that would silently change a document somebody has already been sent.
 * @param pdf the rendered PDF file
 */
export function publishToDraftRelease(pdf: string) {
  const tag = `board/${editionDay()}`;
  const title = `Board report — ${editionDay()}`;
  const run = rows().runnerWith({ echo: false });
  const exists = rows().draftReleaseOf({ repo: REPO, tag, run });
  if (exists && !exists.isDraft) {
    refusePublishedReplacement(tag);
    return;
  }
  attachToDraft({ pdf, tag, title, run, exists });
  process.stdout.write(`https://github.com/${REPO}/releases/tag/${encodeURIComponent(tag)} (draft)\n`);
}

/**
 * Creates the draft that carries the PDF, or uploads it to the draft already there.
 * @param given the PDF, its tag and title, the run, and the existing draft if there is one
 * @param given.pdf the rendered PDF file
 * @param given.tag the release's tag
 * @param given.title the release's title
 * @param given.run the runner the rows calls go through
 * @param given.exists the existing release with this tag, or null
 */
function attachToDraft({ pdf, tag, title, run, exists }: {
  pdf: string; tag: string; title: string; run: DraftRun; exists: DraftOf;
}) {
  if (!exists) {
    rows().createDraftRelease({ repo: REPO, tag, file: pdf, title, notes: DRAFT_NOTES, run });
  } else {
    rows().uploadReleaseAsset({ repo: REPO, tag, file: pdf, run });
  }
}

/**
 * @param tag the published release's tag
 */
function refusePublishedReplacement(tag: string) {
  console.error(`REFUSING to replace assets on ${tag}: it is PUBLISHED, not a draft. A re-render would `
    + "change a document somebody has already been given. Render with --out and deliver by hand, or "
    + "cut a new tag.");
  process.exitCode = 4;
}
