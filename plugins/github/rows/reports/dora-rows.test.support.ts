/** Test support: what the two `dora-rows` test files share. */


export const NOW = Date.parse("2026-10-06T00:00:00Z");

export const EMPTY_MERGED_PAGE = JSON.stringify({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } });
