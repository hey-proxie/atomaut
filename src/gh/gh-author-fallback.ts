/**
 * The switch. `machinery:flag` names it. The plugin's script holds the same name (`plugins/github/wrapper.test.ts` holds the two to one).
 * The wrapper reads it from the canary state (`machinery-canary.json`), where it is OFF when absent, by running the GitHub plugin's script once per authoring call under an app role.
 */
export const REFUSE_AUTHOR_FALLBACK_FLAG = "gh.refuseFallbackAuthor";
