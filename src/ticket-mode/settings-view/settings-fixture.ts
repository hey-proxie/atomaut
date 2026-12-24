/**
 * The host file's example clones and publish run, shared by the settings tests so each reads the same values.
 */
export const clones = { "nbl-ui-netbox": "/repos/nbl-ui-netbox", "nbl-ui-platform": "/repos/nbl-ui-platform", "platform-monorepo": "/repos/platform-monorepo" };

export const PUBLISH_RUN = "post {prs} into {dir}";
