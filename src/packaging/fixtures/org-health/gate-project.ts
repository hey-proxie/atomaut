/**
 * `scratch-project.ts` made ready for one run of the real gate, in the `*.e2e.test.ts` files.
 *
 * THE FLAG LEDGER IS MADE UNREADABLE ON PURPOSE, by a `seats.json` that is no JSON. The gate otherwise runs one `git log` over the tool's own history for each
 * unswitched flag (33 of the 73 programs of a run), for an order both gate tests leave out: it counts what the project under test has not set.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";
import { PROJECT } from "./scratch-project.ts";

writeFileSync(join(PROJECT, ".agent-org", "seats.json"), "not JSON\n");
execFileSync("git", ["init", "--quiet"], { cwd: PROJECT, env: sandboxGitEnvironment() });
