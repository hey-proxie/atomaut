/**
 * Which `lane:<owner>` labels a filed row's Region derives, read from the lane file the merge guard reads, so a typed label cannot disagree with it.
 */
import { isInLane } from "../ownership/lane-ownership.ts";
import { LANE_ANY_LABEL, LANE_PREFIX } from "../project/project-vocabulary.ts";
import type { LaneFile } from "./region-lane-labels.types.ts";

/**
 * Which `lane:<owner>` labels this row's Region touches, read from the same lane file the merge guard reads, through its `isInLane` predicate, so a hand-typed label
 * cannot disagree with the refusal. A review-only lane protects its owner's review, not the right to author, so it derives no label. A Region touching several lanes
 * names all of them, one touching none gets `lane:any`, and a path excepted from a lane does not pull that lane's label onto the row.
 * @param regionFiles the files and directories the Region names
 * @param lanes the lane ownership file, as read
 * @param lanes.lanes the lanes the file lists
 * @returns the lane labels the Region derives
 */
export function laneLabelsFor(regionFiles: string[], lanes: LaneFile): string[] {
  const owners = lanes.lanes
    .filter((lane) => lane.reviewOnly !== true)
    .filter((lane) => regionFiles.some((f) => (f.endsWith("/") ? isDirectoryTouchingLane(f, lane.paths)
      : isInLane(f, lane.paths) && !isInLane(f, lane.except ?? []))))
    .map((lane) => lane.owner);
  return owners.length > 0 ? owners.map((owner) => `${LANE_PREFIX}${owner}`) : [LANE_ANY_LABEL];
}

/**
 * A Region directory (`.github/`) touches a lane whose paths lie inside it, or that it lies inside. Read as a file, `.github/` is in no lane's prefix, and the row
 * would be labelled `lane:any` by omission. An `except` names a file, so it cannot cover a directory.
 * @param directory the Region's directory, ending in `/`
 * @param paths the lane's own prefixes and files
 */
function isDirectoryTouchingLane(directory: string, paths: string[]) {
  return paths.some((path) => path.startsWith(directory) || (path.endsWith("/") && directory.startsWith(path)));
}
