/**
 * The four callers of `gh` that may each hold their own GitHub App: the gate and scripts, the engineer sessions, the decision-holders and the
 * reviewer instances (a11ign/a11ign#5044: the reviewer's approvals are authored by the machine USER `a11ign-bot` until this role is an App). The host file's reader holds the same list
 * (`host-config.ts`'s `GITHUB_ROLES`): this file imports nothing of core, so `wrapper.test.ts` holds the two to one list.
 */
export const GITHUB_ROLES = Object.freeze(["scheduler", "workers", "managers", "reviewer"] as const);
export type GithubRole = typeof GITHUB_ROLES[number];
