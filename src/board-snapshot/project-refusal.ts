/**
 * The one refused read that answers every later one in this process: the token cannot read the Project.
 */

import { PROJECT_UNREADABLE, refusalCause } from "../close-rows-for-merged-pr/settle-closed-status.ts";
import { PROJECT_NUMBER } from "./board-project.ts";
import type { ProjectRefusalState, ReadAction } from "./project-refusal.types.ts";

/**
 * #1425: THE ONE READ FAILURE THAT ANSWERS EVERY LATER READ IN THIS PROCESS, or `null`. A read refused because the
 * token cannot read the Project (#546) is a fact about the token and the Project, not about the item or page asked
 * for, so asking again for the next item spends a request to learn the same thing. Measured on main before this: 7
 * rows settled against an unreadable Project made 7 requests on the scoped route, and 7 full-route mutations made 7.
 * ONLY THAT REFUSAL IS RECORDED. Any other failure, a transient exit or a bad answer about one item, is read again,
 * because it says nothing about the next read. Both routes share it: `board-snapshot.ts` reads through
 * `readUnlessProjectUnreadable` too.
 */
const projectRefusal: ProjectRefusalState = { unreadable: null };

/**
 * Runs `read` unless this process was already refused the Project, quoting the first refusal so `refusalCause` still
 * classifies it. The classification is imported, never copied, so it cannot drift.
 * @template T
 * @param read the read to run when the Project is not known to be unreadable
 * @param subject what the read was for, in the refusal's words
 */
export function readUnlessProjectUnreadable<T>(read: ReadAction<T>, subject: string): T {
  if (projectRefusal.unreadable !== null) {
    throw new Error(`board-snapshot: not reading Project ${PROJECT_NUMBER} again for ${subject} -- an earlier read in `
      + "this process was refused because this token cannot read the Project, so no request was made (#1425). "
      + `The earlier refusal: ${projectRefusal.unreadable.message}`, { cause: projectRefusal.unreadable });
  }
  return readRecordingProjectRefusal(read);
}

function readRecordingProjectRefusal<T>(read: ReadAction<T>): T {
  try {
    return read();
  } catch (error) {
    if (refusalCause((error as Error).message) === PROJECT_UNREADABLE) {
      projectRefusal.unreadable = (error as Error);
    }
    throw error;
  }
}

/** Forgets the recorded refusal, so one test case's cannot refuse another's readable board. */
export function forgetProjectRefusal() {
  projectRefusal.unreadable = null;
}
