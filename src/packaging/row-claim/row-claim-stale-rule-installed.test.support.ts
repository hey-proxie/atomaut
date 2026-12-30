/** The fixtures the tests of `row-claim-stale-rule-installed.test.ts` share with the tests moved out of it. */

/**
 * THE INSTALLED LAYOUT (#3188), in the shape that broke: a consumer repository that tracks NOTHING under `node_modules/`, holding the tool at
 * pnpm's real path, which is where `import.meta.url` points. The guard files are written, never committed -- a committed copy would make the
 * pathspec match a tracked file and hide the defect this test exists for.
 */
export const SHA = "fdb27f9190678ff9ab77806a839915c15011717c";

export const PNPM_DIR = `node_modules/.pnpm/agent-org@https+++codeload.github.com+a11ign+agent-org+tar.gz+${SHA}_typescript@6.0.3/node_modules/agent-org`;
