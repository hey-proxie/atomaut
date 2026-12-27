// @ts-check

const TEST_FILE = /\.(test|spec)\.[^/]*$/;
const CHANGESET_DIR = ".changeset/";
const NO_RELEASE_LINE = /^[ \t]*no-release:[ \t]*(.*?)[ \t]*$/;
const PLACEHOLDER = "<reason>";

/** @param body the pull request's body @returns the reason of the first `no-release:` line that has one, else null */
export function noReleaseReason(body: string): string | null {
  for (const line of body.split(/\r?\n/)) {
    const reason = NO_RELEASE_LINE.exec(line)?.[1];
    if (reason && reason !== PLACEHOLDER) return reason;
  }
  return null;
}

/**
 * @param path the file's path
 * @param releasablePaths the paths whose files ship
 * @returns the file counts: under a releasable path, not a test file, not a changeset
 */
export function isShipped(path: string, releasablePaths: string[]): boolean {
  return !TEST_FILE.test(path) && !path.startsWith(CHANGESET_DIR) && releasablePaths.some((entry) => path.startsWith(entry));
}
