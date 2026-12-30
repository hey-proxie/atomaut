// @ts-check
/** Whether a diff that releases with changesets adds one, or the body says why none is due. */

import type { DiffReading } from "../../../acceptance-commands/acceptance-report-and-closure.ts";
import type { StepVerdict } from "../pr-open-ticket.types.ts";
import type { ChangesetOptions } from "./changeset-check.types.ts";

/** A `no-release:` line, which names why a pull request carries no changeset. The brief's own `<reason>` placeholder is not a reason. */
const NO_RELEASE_LINE = /^\s*no-release:[ \t]*(\S.*)$/m;

/**
 * THE CHANGESET (the worker rules require one): where the tree releases with changesets, the diff adds one (`.changeset/<name>.md`, not the README),
 * or the body says why none is due. A tree with no `.changeset/config.json` is not checked, and says so.
 * @param body the ticket run's body
 * @param diff the changed files of the local tree, as read
 * @param options the repository's changeset facts
 * @param options.hasChangesets whether the tree has a `.changeset/config.json`
 */
export function changesetCheck(body: string, diff: DiffReading, { hasChangesets }: ChangesetOptions): StepVerdict {
  if (!hasChangesets) return { refusal: null, note: "CHANGESET: not checked -- this repository has no .changeset/config.json" };
  if (!diff.ok) {
    return { refusal: `pr-open: REFUSED -- could not read the diff to check for a changeset (${diff.why}). Nothing was sent to GitHub (A11-74).`, note: null };
  }
  const added = (diff.added ?? []).filter((file) => /^\.changeset\/[^/]+\.md$/.test(file) && file !== ".changeset/README.md");
  if (added.length > 0) return { refusal: null, note: `CHANGESET: ${added.join(", ")} added` };
  const release = NO_RELEASE_LINE.exec(body)?.[1].trim();
  if (release !== undefined && !/^<.*>$/.test(release)) return { refusal: null, note: `CHANGESET: no-release -- ${release}` };
  return { refusal: "pr-open: REFUSED -- this repository releases its packages with changesets, and this diff adds none. Add one under `.changeset/`, or "
    + "say why none is due with a `no-release: <reason>` line in the body. Nothing was sent to GitHub (A11-74).", note: null };
}
