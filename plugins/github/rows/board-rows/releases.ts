/** A release's draft state, its creation and its assets. */

import type { CreateDraftReleaseArguments, DraftReleaseArguments, ReleaseDraftState, UploadReleaseAssetArguments } from "../board-rows.types.ts";

/**
 * Whether the tag has a release, and if so whether it is a draft; `null` when there is none, or it cannot be read.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.tag the release's tag
 * @param input.run the runner that asks gh for the answer
 */
export function draftReleaseOf({ repo, tag, run }: DraftReleaseArguments): ReleaseDraftState | null {
  try {
    return JSON.parse(run(["release", "view", tag, "--repo", repo, "--json", "isDraft"]));
  } catch {
    return null;
  }
}

/**
 * Creates a DRAFT release for `tag` with `file` attached.
 *
 * @param input the arguments of the write
 * @param input.repo the repository as `owner/name`
 * @param input.tag the release's tag
 * @param input.file the file attached to the release
 * @param input.title the release's title
 * @param input.notes the release's notes
 * @param input.run the runner that asks gh for the answer
 */
export function createDraftRelease({ repo, tag, file, title, notes, run }: CreateDraftReleaseArguments): void {
  run(["release", "create", tag, file, "--repo", repo, "--draft", "--title", title, "--notes", notes]);
}

/**
 * Uploads `file` to the release of `tag`, replacing an asset of the same name.
 *
 * @param input the arguments of the write
 * @param input.repo the repository as `owner/name`
 * @param input.tag the release's tag
 * @param input.file the file to upload
 * @param input.run the runner that asks gh for the answer
 */
export function uploadReleaseAsset({ repo, tag, file, run }: UploadReleaseAssetArguments): void {
  run(["release", "upload", tag, file, "--repo", repo, "--clobber"]);
}
