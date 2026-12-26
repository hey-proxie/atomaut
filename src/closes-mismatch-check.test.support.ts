/** Test support: the claim records and the two-tracker declaration `closes-mismatch-check.test.ts` and its end-to-end file share. */
import type { ClaimedRow } from "./closes-mismatch-check-program.ts";
import { homeProjectDeclaration } from "./project/project-config.ts";
import { REPO } from "./project/project-identity.ts";
import { claimRecordComment } from "./row-claim-program.ts";
import type { ClaimedRowOptions } from "./closes-mismatch-check.test.support.types.ts";

export const BRANCH = "agent/a-pull-request-that-4770";
export const AT = "2026-10-10T09:00:00Z";
export const comment = (body: string, createdAt = AT) => ({ body, createdAt, author: { login: "a11ign-ai-workers" } });
/**
 * A claim record written by the real writer `claimRecordComment`, so a change to the record's format reaches this test rather than a hand-copied string.
 * @param branch the branch the claim names
 * @param session the worker's session the claim names
 */
export const claim = (branch: string, session = "worker-4770") => comment(claimRecordComment({ session, branch, worktree: "../wt" }));
export const row = (number: number, comments: ReturnType<typeof comment>[], { unreadable = false, repo }: ClaimedRowOptions = {}): ClaimedRow => ({ number, repo, comments, unreadable });
export const OTHER = homeProjectDeclaration().tracker.map((tracker) => tracker.repo).find((repository) => repository !== REPO) ?? "a11ign/agent-org";
export const OTHER_BRANCH = "agent/a-pull-request-that-agent-org-744";
export const OTHER_ROWS = [row(744, [claim(OTHER_BRANCH, "worker-agent-org-744")], { repo: OTHER })];
export const ROWS = [row(4770, [comment("an ordinary comment"), claim(BRANCH)]), row(4800, [claim("agent/something-else-4800", "worker-4800")])];
export const FIXTURE = { repo: "acme/widgets", other: "acme/machinery" };
/**
 * The CLI's tracker list is the home project's, read once at import, and CI's pinned project may declare one tracker only, so a case that needs a second tracker runs under this fixture declaration.
 */
export const FIXTURE_DECLARATION = {
  schema: 1,
  roles: { dir: "roles" },
  tracker: [{ key: "", repo: FIXTURE.repo, board: { owner: "acme", number: 1 } }, { key: "machinery", repo: FIXTURE.other, board: { owner: "acme", number: 2 } }],
  code: [{ key: "", repo: FIXTURE.repo }, { key: "machinery", repo: FIXTURE.other }],
  units: { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] },
  vocabulary: {
    labels: { backlog: "backlog", needsChairman: "needs:chairman", outOfRelease: "out-of-release", blocked: "blocked" },
    prefixes: { lane: "lane:", session: "session:", answer: "answer:" },
    milestones: { roadToVersionOne: "Road to one", outOfRelease: "Out of release" },
    lanesFile: "lanes.json",
    templateFields: { acceptance: "Acceptance", closes: "Closes", fleet: "Fleet" },
    fleetQuestion: "Does it need the fleet?",
    resources: [],
  },
};
