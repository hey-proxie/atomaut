/**
 * Split out of `src/closes-mismatch-check.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: AGENT, AT, BRANCH, CHECK_CLI, CLOSES, FIXTURE, FIXTURE_DECLARATION, HEAD, Host, NONE, OTHER, OTHER_BRANCH, OTHER_ROWS, OTHER_TIP, ROWS, claim, claimedWorld, cliVerdict, comment, commentsOf, comparedOn, head, host, linesOf, onTwoTrackers, release, row, runCheck, twoTrackerHost, twoTrackerVerdict, twoTrackerWorld, whyOf.
 */
// @ts-check

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  closesVerdictOf, lookupClaimedRowsOfTrackers, lookupConsumerFile, lookupPrHead,
  trackerReposFor, type ClaimedRow, type ClosesFacts, type PrHead,
} from "./closes-mismatch-check.ts";
import { lookupClosingIssues, lookupRecentClosesPrs } from "./merge-guard/lookups.ts";
import { CLAIM_LABEL } from "./claim-labels.ts";
import { substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import { fakeRow } from "./plugins/fakes/code-host-rows.ts";
import { deliberateRefusalVerdict } from "./deliberate-refusal.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { claimRecordComment } from "./row-claim.ts";
import { REPO } from "./project-identity.ts";
import type { ClosesDeclaration } from "./acceptance-commands/command-classes-and-declarations.ts";
import { tmpDir } from "./lib/tmp-fixture.ts";

export const NONE: ClosesDeclaration = { kind: "none", reason: "the follow-up is another row" };

export const CLOSES: ClosesDeclaration = { kind: "closes", numbers: [4770] };

export const BRANCH = "agent/a-pull-request-that-4770";

export const AT = "2026-10-10T09:00:00Z";

export const comment = (body: string, createdAt = AT) => ({ body, createdAt, author: { login: "a11ign-ai-workers" } });

export const claim = (branch: string, session = "worker-4770") => comment(claimRecordComment({ session, branch, worktree: "../wt" }));

export const release = () => comment(claimRecordComment({ session: "worker-4770", released: true }), "2026-10-10T10:00:00Z");

export const row = (number: number, comments: ReturnType<typeof comment>[], { unreadable = false, repo }: { unreadable?: boolean; repo?: string } = {}): ClaimedRow => ({ number, repo, comments, unreadable });

export // agent-org#744: a declared tracker other than the default one (the machinery rows of `a11ign/agent-org`, in a11ign's own declaration).
const OTHER = homeProjectDeclaration().tracker.map((tracker) => tracker.repo).find((repo) => repo !== REPO) ?? "a11ign/agent-org";

export const OTHER_BRANCH = "agent/a-pull-request-that-agent-org-744";

export const OTHER_ROWS = [row(744, [claim(OTHER_BRANCH, "worker-agent-org-744")], { repo: OTHER })];

export const head = (branch: string, { fork = false }: { fork?: boolean } = {}): PrHead => ({ branch, fork });

export const ROWS = [row(4770, [comment("an ordinary comment"), claim(BRANCH)]), row(4800, [claim("agent/something-else-4800", "worker-4800")])];

export /** The comments of a claimed row as the world keeps them, in order. */
const commentsOf = (comments: ClaimedRow["comments"]) => comments.map((c, i) => ({ id: i + 1, body: String(c.body), createdAt: String(c.createdAt), author: c.author?.login }));

export // agent-org#744: the CLI's tracker list is the HOME project's declaration, read once at import, and CI's pinned project may declare one tracker
// only. So a case that needs a second tracker runs under a host of its own: a project of nobody's, with a default tracker and a second one.
const FIXTURE = { repo: "acme/widgets", other: "acme/machinery" };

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

export const linesOf = (verdict: { lines: string[] }) => verdict.lines.join("\n");

export const twoTrackerVerdict = (body: string) => cliVerdict(body, { prRepo: FIXTURE.repo, declaration: { tracker: FIXTURE_DECLARATION.tracker, code: FIXTURE_DECLARATION.code } });

export /** The reads of the CLI (`cliFacts`), composed from the module's own default lookups: the pull request is #4800 of `prRepo`, the comparison is `closesVerdictOf`, and `declaration` names the trackers read. */
function cliVerdict(body: string, { prRepo = REPO, declaration = homeProjectDeclaration() }: { prRepo?: string; declaration?: Parameters<typeof trackerReposFor>[1] } = {}) {
  const facts: ClosesFacts = {
    resolved: () => lookupClosingIssues(4800, prRepo),
    claimed: { head: lookupPrHead, rows: (repo) => lookupClaimedRowsOfTrackers(trackerReposFor(repo, declaration)) },
    acceptance: () => ({ text: "", named: "the body" }),
    consumerFile: lookupConsumerFile,
    recent: () => lookupRecentClosesPrs(),
  };
  return closesVerdictOf(body, 4800, prRepo, facts);
}

export const onTwoTrackers = (setup: ReturnType<typeof twoTrackerWorld>, branch: string, body: string) => comparedOn(setup, branch, body, { ask: twoTrackerVerdict });

export // agent-org#744: a project of nobody's, with a default tracker and a second one. The rows of the second tracker are the world's foreign rows.
function twoTrackerWorld() {
  const setup = claimedWorld();
  setup.world.repo = FIXTURE.repo;
  setup.world.foreignRows.set(`${FIXTURE.other}#744`, fakeRow(setup.world, 744, { labels: [CLAIM_LABEL], comments: commentsOf(OTHER_ROWS[0].comments) }));
  return setup;
}

export /** The fake code host the default reads ask: the tracker's repository is `REPO`, and each seeded claimed row carries the claim label and its comments in order. */
function claimedWorld(rows: ClaimedRow[] = ROWS) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = REPO;
  for (const { number, comments } of rows) world.rows.set(number, fakeRow(world, number, { labels: [CLAIM_LABEL], comments: commentsOf(comments) }));
  const pull = (number: number, headRefName: string, over: object = {}) => world.pulls.set(number, { number, body: "", headRefName, labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: AT, comments: [], ...over });
  substituteCodeHost(host);
  return { host, world, pull };
}

export /** Pull request #4800 on `branch` (with the rows GitHub resolves it as closing, `closes`) in the world of `setup`, compared as `main` does for `body`. */
function comparedOn(setup: Pick<ReturnType<typeof claimedWorld>, "pull">, branch: string, body: string, { closes = [], ask = cliVerdict }: { closes?: { number: number; labels: string[] }[]; ask?: typeof cliVerdict } = {}) {
  setup.pull(4800, branch, { closes });
  return ask(body);
}

export const CHECK_CLI = fileURLToPath(new URL("./closes-mismatch-check.ts", import.meta.url));

export function runCheck(world: { headRef: string; rows: ClaimedRow[] | "fail"; other?: ClaimedRow[] | "fail" }, body: string) {
  const dir = tmpDir("closes-claimed-branch-");
  const fake = join(dir, "gh");
  const twoTrackers = world.other !== undefined;
  const repo = twoTrackers ? FIXTURE.repo : REPO;
  const pull = { head: { ref: world.headRef, repo: { full_name: repo } }, base: { repo: { full_name: repo } } };
  const issuesOf = (list: ClaimedRow[] | "fail" | undefined) => ({ data: { repository: { issues: { totalCount: list === undefined || list === "fail" ? 0 : list.length,
    nodes: list === undefined || list === "fail" ? [] : list.map((r) => ({ number: r.number, comments: { totalCount: r.comments.length, nodes: r.comments } })) } } } });
  const rows = issuesOf(world.rows);
  const own = { data: { repository: { pullRequest: { closingIssuesReferences: { nodes: [] } } } } };
  writeFileSync(join(dir, "pull.json"), JSON.stringify(pull));
  writeFileSync(join(dir, "rows.json"), JSON.stringify(rows));
  writeFileSync(join(dir, "other.json"), JSON.stringify(issuesOf(world.other)));
  writeFileSync(join(dir, "own.json"), JSON.stringify(own));
  writeFileSync(fake, `#!/bin/sh
case "$*" in
  *pulls/*) cat "${dir}/pull.json" ;;
  *"issues(states"*"name=${FIXTURE.other.split("/")[1]}"*) [ "${world.other === "fail"}" = true ] && exit 1; cat "${dir}/other.json" ;;
  *"issues(states"*) [ "${world.rows === "fail"}" = true ] && exit 1; cat "${dir}/rows.json" ;;
  *) cat "${dir}/own.json" ;;
esac
`);
  chmodSync(fake, 0o755);
  const result = spawnSync(process.execPath, [CHECK_CLI, "4800"], {
    encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PR_BODY: body, ...(twoTrackers ? { ATOMAUT_HOST: twoTrackerHost(dir) } : {}) },
  });
  return { status: result.status, out: result.stdout };
}

export /** A host file whose primary project declares two trackers, in a fresh directory. @param {string} dir @returns {string} */
function twoTrackerHost(dir: string): string {
  const checkout = join(dir, "checkout");
  mkdirSync(join(checkout, ".agent-org"), { recursive: true });
  mkdirSync(join(checkout, "roles"));
  writeFileSync(join(checkout, "roles/sessions.json"), JSON.stringify({ live: [{ name: "ceo" }], retired: [] }));
  writeFileSync(join(checkout, ".agent-org/project.json"), JSON.stringify(FIXTURE_DECLARATION));
  const hostFile = join(dir, "host.json");
  writeFileSync(hostFile, JSON.stringify({
    schema: 1, home: "/home/agent", binDir: "/home/agent/.local/bin", primary: "proj",
    projects: [{ id: "proj", checkout }], gh: { workers: "/home/agent/workers", leads: "/home/agent/leads", leadsHeader: [], leadsWorkspaces: [] },
  }));
  return hostFile;
}

export const HEAD = "a".repeat(40);

export const OTHER_TIP = "b".repeat(40);

export const AGENT = "a11ign-ai-workers";

export const whyOf = (verdict: ReturnType<typeof deliberateRefusalVerdict>): string => (verdict.kind === "clear" ? "" : verdict.why);

export type Host = {
  author?: string; state?: string; headSha?: string; headRef?: string; headRepo?: string; baseRepo?: string; labels?: string[]; body?: string;
  tip?: string | null; resolved?: number[] | null; pull?: "unreadable" | "ok";
};

export function host(fact: Host = {}) {
  const pullFacts = { author: AGENT, state: "open", headSha: HEAD, headRef: "agent/a-row-1501", headRepo: REPO, baseRepo: REPO, labels: [] as string[],
    body: "Closes #1", tip: HEAD as string | null, resolved: [1] as number[] | null, pull: "ok", ...fact };
  const asked: string[][] = [];
  const run = (args: string[]): string => {
    asked.push(args);
    const path = args[0] === "api" ? args[args.length > 1 && args[1] === "--paginate" ? 2 : 1] : "";
    if (path === `repos/${REPO}/pulls/7`) {
      if (pullFacts.pull === "unreadable") throw new Error("HTTP 502");
      return JSON.stringify({ state: pullFacts.state, user: { login: pullFacts.author }, labels: pullFacts.labels.map((name) => ({ name })), body: pullFacts.body,
        head: { sha: pullFacts.headSha, ref: pullFacts.headRef, repo: { full_name: pullFacts.headRepo } }, base: { repo: { full_name: pullFacts.baseRepo } } });
    }
    if (path === `repos/${REPO}/git/ref/heads/${pullFacts.headRef}`) {
      if (pullFacts.tip === null) throw new Error("HTTP 404");
      return JSON.stringify({ object: { sha: pullFacts.tip } });
    }
    if (args.some((arg) => arg.includes("closingIssuesReferences"))) {
      if (pullFacts.resolved === null) throw new Error("HTTP 502");
      return JSON.stringify({ data: { repository: { pullRequest: { closingIssuesReferences: { nodes: pullFacts.resolved.map((number) => (
        { number, title: "a row", repository: { nameWithOwner: REPO }, labels: { nodes: [] } })) } } } } });
    }
    if (path === `repos/${REPO}/issues/1`) return JSON.stringify({ body: "a row naming no test" });
    return "";
  };
  return { run, asked, verdict: (reads = {}) => deliberateRefusalVerdict({ number: 7, repo: REPO, run, reads }) };
}
