/**
 * (agent-org#1240) PACING THE GATE'S GRAPHQL SPEND, AND READING THE OTHER REPOSITORIES ON A WEBHOOK TICK ONLY WHERE THE EVENTS NAMED THEM.
 *
 * ONE FLAG, DEFAULT OFF: the machinery flag `gate.graphqlPacing` in `machinery-canary.json`, switched by `machinery:flag` (the canary turns it off
 * on a degraded signal). Off IS the current behaviour, and switching it off is the revert (named in the PR). Flag on, the gate reads the GraphQL pool off the probe it already makes, and when fewer than
 * {@link GRAPHQL_RESERVE} points are left it skips `orgHealth` FIRST, because a reviewer order for a settled-green pull request in another repository
 * is the cheapest read it makes and the other repositories are where those orders come from (agent-org#1417). Below {@link GRAPHQL_FLOOR} it skips the
 * other repositories' lanes too. A skipped lane is REPORTED unread, never clean (`unreadLanes`). A pool that cannot be read is NOT below the reserve:
 * the reads then fail on their own and are reported as they are.
 *
 * Flag on AND a webhook tick, the primary's tracker lanes and `orgHealth` are read only when the event queue (`A11Y_TICK_SCOPES_FILE`) names the
 * home repository, or when the home's last whole read is older than {@link GRAPHQL_SWEEP_MINUTES} (`primaryDue`). The other repositories are read
 * only when the event queue names their repository, or when their last whole read is older than {@link GRAPHQL_SWEEP_MINUTES}. A repository an event
 * gate drops is REPORTED unread (`unreadScopes`), never clean. A missing or malformed event file reads them all, as a poll tick does.
 *
 * THE CLOCK IS AN ARGUMENT, never read here, so the rules are pinned without waiting for one.
 */

export const PACING_FLAG = "gate.graphqlPacing";
