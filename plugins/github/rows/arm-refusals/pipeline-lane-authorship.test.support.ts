/** The sweep over one open pull request (#7) of a project whose only lane is the pipeline: the project, the host file and what `gh` answers, shared by the unit and end-to-end tests. */
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { GhCases } from "../../../../src/pulls/auto-arm-sweep-process.test.support.types.ts";
import type { LaneAuthorshipFacts } from "./pipeline-lane-authorship.test.support.types.ts";
import { printed } from "./sweep-drive.test.support.ts";

export const REPO = "a11ign/a11ign";
export const LEADS = "a11ign-ai-leads";
export const WORKERS = "a11ign-ai-workers";
export const WORKFLOW = ".github/workflows/ci.yml";
export const CARVED_OUT = ".github/workflows/consumer-gate.yml";
export const BOT = "a11ign-workers[bot]";
export const MANAGERS_BOT = "a11ign-managers[bot]";
/** How GraphQL spells the managers App's author: its `Bot` login without the `[bot]` suffix. */
export const MANAGERS_BARE = "a11ign-managers";

const PIPELINE = { lane: "the pipeline", owner: "ceo", branchPrefixes: ["ceo/"], paths: [".github/workflows/"],
  why: "trunk health", except: [CARVED_OUT], reviewOnly: true };
const LANES = { lanes: [PIPELINE] };

const FIXTURE_PROJECT = fileURLToPath(new URL("../../../../src/packaging/fixtures/host-project-paths/project", import.meta.url));

/**
 * The fixture project copied into `directory` with `PIPELINE` as its only lane, and the host file naming it: the sweep reads its lanes the way production does, through `HOME_CHECKOUT`.
 * @param directory an empty directory
 * @returns the host file's path, for `ATOMAUT_HOST`
 */
export function writeLaneHost(directory: string): string {
  const project = join(directory, "project");
  cpSync(FIXTURE_PROJECT, project, { recursive: true });
  mkdirSync(join(project, "docs"));
  writeFileSync(join(project, "docs", "lane-ownership.json"), JSON.stringify(LANES));
  const hostFile = join(directory, "host.json");
  writeFileSync(hostFile, JSON.stringify({ schema: 1, home: directory, binDir: join(directory, "bin"), primary: "fixture",
    projects: [{ id: "fixture", checkout: project }],
    gh: { workers: join(directory, "workers"), leads: join(directory, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
  return hostFile;
}

const PULL = (author: string) => `{"state":"open","user":{"login":"${author}"},"labels":[],"body":"Closes #1","head":{"sha":"abc123","ref":"agent/lane-7","repo":{"full_name":"a11ign/a11ign"}},"base":{"repo":{"full_name":"a11ign/a11ign"}}}`;
const CLOSING_ROW = '{"data":{"repository":{"pullRequest":{"closingIssuesReferences":{"nodes":[{"number":1,"title":"a row","repository":{"nameWithOwner":"a11ign/a11ign"},"labels":{"nodes":[]}}]}}}}}';

/**
 * What `gh` answers for the pull request.
 * @param given the pull request
 * @param given.author the login that opened it
 * @param given.files the paths it changes
 * @param given.tip the commit its branch is at
 */
export const casesFor = ({ author, files, tip }: LaneAuthorshipFacts): GhCases => [
  ["*timelineItems*", printed('{"mergeQueueEntry":null,"timelineItems":{"nodes":[]}}')],
  ["api repos/a11ign/a11ign/pulls/7", printed(PULL(author))],
  ["api repos/a11ign/a11ign/git/ref/heads/agent/lane-7", printed(`{"object":{"sha":"${tip}"}}`)],
  ["*closingIssuesReferences*", printed(CLOSING_ROW)],
  ["*api graphql*", printed('[{"number":7,"isDraft":false,"merged":false,"autoMergeRequest":null,"mergeQueueEntry":null}]')],
  ["*--json labels*", printed("[]")],
  ["*--json author*", printed(author)],
  ["*--json headRefOid*", printed("abc123")],
  ["*check-runs*", printed("3")],
  ["*/files*", { out: files.map((file) => `${file}\n`).join("") }],
];
