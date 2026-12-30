/**
 * RULE: DOES THIS ROW'S OWN REGION OVERLAP AN OPEN PR'S ACTUAL FILES? -- B4, #462. See
 * `packages/agent-org/src/row-claim/overlap/file-overlap-rule.ts` for the full account -- it found its first real collision
 * before it was built (two sessions independently avoiding `.github/workflows/auto-arm.yml`), and the
 * gate is usually silent (4 open PRs, 23 files, ZERO pairwise overlap, measured 2026-09-08T04:48:51Z), so
 * ITS OWN ACCEPTANCE MUST BE A CONSTRUCTED OVERLAP -- passing by never firing proves nothing.
 * The tool must be imported after ATOMAUT_HOST is set, because it reads its project from that host file.
 * A zero-file PR can be a merged PR whose diff reads empty by construction, so it is surfaced and never trusted as no overlap.
 * The row's own PR exclusion is one `if` away from disabling B4 entirely, so its two negative tests must stay beside the positive one.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach } from "node:test";
import { fileURLToPath } from "node:url";

import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { OpenPullOptions } from "./row-claim-file-overlap-fixture.types.ts";
import { trackedProjectStandIn } from "./tracked-project.test.support.ts";

/** Each directory counts as a Region path because the project tree tracks it, since git reads the working directory, which is the project. */
const TRACKED_DIRS = ["packages", "scripts", "docs", ".github", ".claude"];
const SCRATCH = mkdtempSync(join(tmpdir(), "row-claim-file-overlap-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
/**
 * The tool reads its project from ATOMAUT_HOST, and with none set that is a11ign's live checkout, so this recorded copy is the project.
 * Git answers for the copy as for a repository with no commit (`tracked-project.test.support.ts`), so its root files read as none whatever a11ign holds.
 */
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
for (const directory of TRACKED_DIRS) {
  mkdirSync(join(PROJECT, directory), { recursive: true });
  writeFileSync(join(PROJECT, directory, "tracked"), "");
}
after(standInForFile(trackedProjectStandIn(PROJECT)));
process.chdir(PROJECT);

export const { declaredClosedRows, fileOverlapReason, lookupBlockersOf, lookupOpenPrFiles } = await import("../../row-claim/overlap/file-overlap-rule.ts");
export const { lookupMyRegionFiles } = await import("../../row-claim/overlap/file-overlap-rule/region-reads.ts");
export const { lookupIssueBody } = await import("../../row-claim/eligibility/template-fields-rule.ts");
export const { declaredRegionFiles } = await import("../../specs/region-paths.ts");
export const { forgetActivation, substituteCodeHost } = await import("../../plugins/active.ts");
export const { createFakeCodeHost } = await import("../../plugins/fakes/code-host.ts");
export const { fakeRow } = await import("../../plugins/fakes/code-host-rows.ts");

afterEach(() => forgetActivation());
/**
 * The fake code host answers from the world the test seeds and ignores the run it is handed, so this run fails the test if anything reaches it.
 * The argument lists the lookups send to GitHub are checked by plugins/github/rows/rules/rules-rows.test.ts, not here.
 */
export const unreached = (): string => { throw new Error("a run was made: the code host's rows answer from the world, not from a `gh`"); };

export type World = ReturnType<typeof fakeWorld>;

/**
 * An open pull request of the world, with the files it changes and what else the lookup reads.
 * @param pull the pull request to add
 * @param pull.world the fake code host's world the pull request joins
 * @param pull.number the pull request's number
 * @param pull.files the paths the pull request changes
 * @param pull.over fields that replace the defaults, such as the body or the labels
 */
export function openPull({ world, number, files, over = {} }: OpenPullOptions): void {
  world.pulls.set(number, { number, body: "", headRefName: "", labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-01T00:00:00Z", comments: [], files, ...over });
}

/**
 * The one repository the lookups read: the world's own.
 * The declaration lists two repositories, and keyed-repository-review.test.ts pins that the real lookup reads both.
 * @param world the fake code host's world, whose repository is read
 */
export const oneRepository = (world: World) => [{ key: "", repo: world.repo }];

/**
 * An open pull request whose list is complete: its count is its list's length.
 * @param number the pull request's number
 * @param files the paths it changes
 */
export const pr = (number: number, files: string[]) => ({ number, files, changedFiles: files.length });

/** The fake code host in place, and its world. */
export function fakeWorld() {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host.rowsWorld;
}

export const REGION_FILE = ".claude/rules/agent-practices.md";

/**
 * An open pull request with these files that declares the rows it closes.
 * @param number the pull request's number
 * @param files the paths it changes
 * @param closes the row numbers its body declares it closes
 */
export const prClosing = (number: number, files: string[], closes: number[]) =>
  ({ number, files, changedFiles: files.length, closes });
