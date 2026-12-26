/**
 * Test support: the recorded project the outcome clock's tests run against, and the host file that names it. The host file and the working directory are set here, before a test imports the tool,
 * since the tool resolves the fixture project at import; org-health.test.ts explains the recorded project.
 */
import { cpSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { Restore } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

/**
 * Makes the project and its host file, names the host file in `ATOMAUT_HOST` and moves into the project.
 * @param prefix the prefix of the folder's name
 */
export function standInRecordedProject(prefix: string): void {
  const scratch = temporaryDirectoryForFile(prefix);
  const project = join(scratch, "project");
  cpSync(fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url)), project, { recursive: true });
  const hostFile = join(scratch, "host.json");
  writeFileSync(hostFile, JSON.stringify({ schema: 1, home: scratch, binDir: join(scratch, "bin"), primary: "fixture",
    projects: [{ id: "fixture", checkout: project }],
    gh: { workers: join(scratch, "workers"), leads: join(scratch, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
  process.env.ATOMAUT_HOST = hostFile;
  process.chdir(project);
}

/** The org-health tick asks `ps` for dispatched lab jobs: it is told there are none until the returned function is called, so a test that runs the tick starts no program. */
export const answerNoLabJobs = (): Restore => standInForFile(({ file }) => (file === "ps" ? {} : undefined));
