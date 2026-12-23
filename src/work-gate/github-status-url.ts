// @ts-check
/**
 * Where the gate reads GitHub's own status. It imports nothing, because the test suite's offline `fetch` preloads it into every Node process a test starts, so it must load nothing more. It sits beside `causes/` because a cause module may not import another cause module.
 */

/** GitHub's status page summary, which the gate asks once a tick (#3723). */
export const GITHUB_STATUS_URL = "https://www.githubstatus.com/api/v2/summary.json";
