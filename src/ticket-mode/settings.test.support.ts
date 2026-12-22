/**
 * Split out of `src/ticket-mode/settings.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: PUBLISH_RUN, clones.
 */
// @ts-check

export const clones = { "nbl-ui-netbox": "/repos/nbl-ui-netbox", "nbl-ui-platform": "/repos/nbl-ui-platform", "platform-monorepo": "/repos/platform-monorepo" };

export // A11-158: `enabled` is what makes a plugin none. A disabled publisher is `publish: null`, so the board refuses to queue a publish run and publishes nothing.
const PUBLISH_RUN = "post {prs} into {dir}";
