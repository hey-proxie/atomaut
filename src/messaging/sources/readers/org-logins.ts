/** Which GitHub authors are the org's own. It imports nothing, so a reader of the list loads nothing else. */

export const ORG_ACCOUNT_LOGINS = Object.freeze(["a11ign-ai-workers", "a11ign-ai-leads", "a11ign-bot"]);
export const ORG_APP_SLUGS = Object.freeze(["a11ign-scheduler", "a11ign-workers", "a11ign-managers"]);

/**
 * THE ORG'S OWN GITHUB LOGINS, whose comments on a fix row say what is being done. **The one list**: a login added here is read by every reader of it.
 *
 * Two kinds. The ACCOUNTS are people-shaped logins the org's sessions act as. The APPS are the GitHub Apps the org runs, and an App is spelled three ways by three readers of the same author: `<slug>[bot]` in
 * REST (a comment's `user.login`, a commit's author), `<slug>` for a GraphQL `Bot` node and `app/<slug>` in `gh pr list --json author`. Left out, an App's
 * write reads as a person: "not the org's word" on a fix row.
 */
export const ORG_LOGINS = Object.freeze([...ORG_ACCOUNT_LOGINS, ...ORG_APP_SLUGS.flatMap((slug) => [`${slug}[bot]`, slug, `app/${slug}`])]);
