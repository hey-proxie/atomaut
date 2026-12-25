/**
 * The project the org-health tests stand in, laid out when this module is imported: the gate reads the project's roster, git and declaration from its
 * working directory, so this copy of the fixture becomes the working directory of the importing process and of the gates it starts. With no `ATOMAUT_HOST`
 * the layout answers a11ign's live checkout, and a change there would change a test's verdict.
 */
import { after } from "node:test";
import { mkdtempSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRATCH = mkdtempSync(join(tmpdir(), "org-health-project-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

export const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("./project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
process.chdir(PROJECT);
