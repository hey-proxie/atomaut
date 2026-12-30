/** The line of the ticket that only a release can meet. */
export const RELEASE_LINE = "A real macOS `atomaut update` installing the UI build is quoted.";
/** A ticket with one release-only line under Before merge, as the planner's moves are tried on. */
export const TICKET = ["Fix the update.", "", "## Done-when", "", "### Before merge", "", "* The tests above pass.", `* ${RELEASE_LINE}`, "", "### After merge", "",
  "* For a week, no card asks for it. The chairman, after a week.", "", "## Notes", "", "- aside", ""].join("\n");
