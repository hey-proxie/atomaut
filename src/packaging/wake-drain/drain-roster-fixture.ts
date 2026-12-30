/**
 * The fixture the wake drain tests share, starting no program: a copy of the project whose roster marks the standing engineers drained, and the herdr and code-host fakes they are driven through.
 */
/**
 * #2324: the standing engineers are DRAINED: none of the three takes a new row. Every fact read here -- herdr, GitHub (the fake code host's rows), the two ledgers -- is
 * injected, seeded or stubbed on PATH, so the row's Acceptance is a command the job can RUN.
 */
/**
 * Every reader resolves its project from `$ATOMAUT_HOST` at import, and without it the layout answers a11ign's live checkout, so the host file is set FIRST and the tool is imported AFTER it, dynamically.
 * An engineer that finishes a row and claims the next one itself keeps the history the design exists to drop, so `claimRow` refuses a drained role.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { DrainFlaggedSessions } from "./drain-roster-fixture.types.ts";
export const FIXTURE_DIR = mkdtempSync(join(tmpdir(), "wake-drain-roster-"));
/**
 * A verdict that moves when a11ign merges is not a verdict about this tool (agent-org #77 and #79), so the project is a recorded copy in a temp directory, and no `git` the tool asks resolves to the repository this file sits in.
 */
export const PROJECT = join(FIXTURE_DIR, "project");
cpSync(fileURLToPath(new URL("../fixtures/wake-drain/project", import.meta.url)), PROJECT, { recursive: true });
mkdirSync(join(PROJECT, "packages/agent-org/src"), { recursive: true });
writeFileSync(join(PROJECT, "packages/agent-org/src/wake.ts"), "");
/** The children the tool spawns inherit `ATOMAUT_HOST`, which is set from this file. */
export const HOST_FILE = join(FIXTURE_DIR, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: FIXTURE_DIR, binDir: join(FIXTURE_DIR, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(FIXTURE_DIR, "workers"), leads: join(FIXTURE_DIR, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
export const { copyToolAndProject, importClosure, toolFile } = await import("../tool-copy/copied-tool-fixture.ts");
export const { engineerRoles } = await import("../../ticket-mode/seat-prompt/delivered-text.ts");
export const { activeDrain, drainedRoles, drainInForce } = await import("../../wake/release-line-and-seats/drain-and-cycle-count.ts");
export const { sparePathsFrom } = await import("../../wake/session-endings.ts");
export const { drainReason } = await import("../../row-claim/eligibility/runner-rule.ts");
export const { claimRow } = await import("../../row-claim/claim-writes/label-claim.ts");
export const { REPO } = await import("../../project/project-identity.ts");
export const { createFakeCodeHost } = await import("../../plugins/fakes/code-host.ts");
export const { fakeRow } = await import("../../plugins/fakes/code-host-rows.ts");
export const { substituteCodeHost, forgetActivation } = await import("../../plugins/active.ts");
/**
 * The three standing engineers, drained in the fixture roster. A drained role is never spawned into, even when absent: an instance started under its address would be refused at the claim and sit holding the row.
 */
export const STANDING = ["worker-capture", "worker-judge", "worker-tooling"];

export const SESSIONS_JSON = ".agent-org/roles/sessions.json";

/**
 * THE ROSTER AS IT WAS BEFORE #2505, AS A FIXTURE. The drain mechanism outlived its only user: #2505 retired the three
 * standing engineers, so a11ign's real file marks NO role `drain` and every test below that needs a drained role would have
 * nothing to drain. The fixture project's roster is that file as it stood at `90b65b787` -- the three standing engineers
 * `role: "engineer"`, `drain: true`, in file order, before the spare family -- so `engineerRoles`, `drainedRoles`,
 * `activeDrain` and the row-claim CLI are each driven through the READER of a file that marks them, not through a
 * literal list. That a11ign's own file marks none is a11ign's invariant (#3233), not this suite's.
 */
export const DRAINED_SESSIONS = join(PROJECT, SESSIONS_JSON);
/** The copy's roster, which the CLI reads, marks the standing three drained. */
export const DRAINED_SESSIONS_TEXT = readFileSync(DRAINED_SESSIONS, "utf8");
/**
 * What `engineerRoles` reads from the fixture: the standing three. The spares are a family that grows, so no test reads the spares off this list.
 */
export const DRAINED_ROSTER = engineerRoles(DRAINED_SESSIONS);
/**
 * A ledger line carries `rows`, and only a clean line with exactly one row counts; a line without it is legacy. The ledger, not the roster, decides whether the drain is in force.
 */
export const CLEAN_CYCLE = JSON.stringify({ role: "worker-4", row: 2131, at: 1, rows: [2131], clean: true, why: "fixture" });

/**
 * A ledger file's text as `activeDrain`'s `read` -- cast once here, since a `readFileSync` overload set is not a lambda.
 * @param text the ledger's text, returned for any read
 */
export const reading = (text: string) => (() => text) as unknown as typeof readFileSync;

/**
 * The fixture roster, except the `drain` field is gone.
 * @param directory the directory the edited roster is written into
 */
export function withoutDrainField(directory: string): string {
  const file = JSON.parse(DRAINED_SESSIONS_TEXT) as DrainFlaggedSessions;
  for (const s of file.live) delete s.drain;
  const path = join(directory, "sessions-undrained.json");
  writeFileSync(path, JSON.stringify(file));
  return path;
}
