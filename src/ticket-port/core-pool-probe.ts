import { rows } from "../plugins/rows.ts";

/**
 * `gh api user -i`: the core pool's `X-Ratelimit-*` headers on a REST answer. It is asked when a refusal is diagnosed, not when
 * this module loads, since the code host is reached by `rows()`.
 */
export const corePoolProbe = (): readonly string[] => rows().corePoolProbe;
