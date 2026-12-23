/** (#1518) `gh api user -i`: the core pool's `X-Ratelimit-*` headers on a REST answer. The probe `plugins/github/wrapper/gh` sends for a refusal that names no GraphQL. It lives here and not in `api-pool.ts` because the committed call baseline (`gh-call-ratchet.test.ts`) lets only the plugin hold a second `api` call shape. */
export const CORE_POOL_PROBE = Object.freeze(["api", "user", "-i"]);
