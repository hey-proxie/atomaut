// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs the real `pr:hold` over the fake code host in a child process; the child has no `gh` on its PATH and starts none
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME_CHECKOUT, PROJECT_DECLARATION_PATH } from "../../project/project-config.ts";
import type { HoldProject, HoldRun, HoldSpec, HoldWorld } from "./pr-hold-cli.types.ts";

export type { HoldPull, HoldRepoSpec } from "./pr-hold-cli.types.ts";

const CHILD = fileURLToPath(new URL("./pr-hold-cli-child.test.support.ts", import.meta.url));
const CLI = fileURLToPath(new URL("../../pulls/pr-hold.ts", import.meta.url));

/**
 * Runs `pr-hold.ts` with `argv` over the fake code host `spec` describes, in the project `project` declares. No `gh` answer is stubbed, so how GitHub words its answers is left to the GitHub plugin's own tests.
 */
export function holdOverFake(project: HoldProject, spec: HoldSpec, ...argv: string[]): HoldRun {
  const directory = mkdtempSync(join(tmpdir(), "pr-hold-fake-"));
  try {
    return runChild(directory, { project, spec }, argv);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * The PATH holds no `gh`, so a command that reached for one fails where it stands instead of reaching GitHub.
 * @param directory the temporary home the child runs in
 * @param input the project and the fake world it runs over
 * @param input.project the project the command reads its declared repositories from
 * @param input.spec the fake world of each repository the command may be aimed at
 * @param argv the command line the child runs with
 */
function runChild(directory: string, { project, spec }: HoldWorld, argv: string[]): HoldRun {
  const out = join(directory, "after.json");
  writeFileSync(join(directory, "spec.json"), JSON.stringify({ ...spec, cli: CLI, out }));
  const result = spawnSync(process.execPath, [CHILD, ...argv], { encoding: "utf8",
    env: { PATH: directory, HOME: directory, PR_HOLD_FAKE_SPEC: join(directory, "spec.json"), ATOMAUT_HOST: declareProject(directory, project) } });
  const after = JSON.parse(readFileSync(out, "utf8")) as Pick<HoldRun, "asked" | "repos">;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, ...after };
}

/**
 * The host's own declaration with `tracker` and `code` replaced, so the keys the test names are declared exactly as the first repository is; returns the host file.
 * @param directory the temporary home the host file is written into
 * @param project the project whose repositories are declared
 * @param project.first the repository the primary key is declared with
 * @param project.keyed each other key, with the repository it is declared with
 */
export function declareProject(directory: string, { first, keyed }: HoldProject): string {
  mkdirSync(join(directory, ".agent-org"), { recursive: true });
  const own = JSON.parse(readFileSync(join(HOME_CHECKOUT, PROJECT_DECLARATION_PATH), "utf8")) as Record<string, unknown>;
  writeFileSync(join(directory, PROJECT_DECLARATION_PATH), JSON.stringify({ ...own, tracker: [{ key: "", repo: first, board: { owner: "a11ign", number: 1 } }],
    code: [{ key: "", repo: first }, ...Object.entries(keyed).map(([key, repository]) => ({ key, repo: repository }))] }));
  const host = join(directory, ".agent-org", "host.json");
  writeFileSync(host, JSON.stringify({ schema: 1, home: directory, binDir: directory, primary: "fx", tool: directory, projects: [{ id: "fx", checkout: directory }] }));
  return host;
}
