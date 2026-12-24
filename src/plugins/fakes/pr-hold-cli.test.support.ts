// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs the real `pr:hold` over the fake code host in a child process; the child has no `gh` on its PATH and starts none
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME_CHECKOUT, PROJECT_DECLARATION_PATH } from "../../project/project-config.ts";

const CHILD = fileURLToPath(new URL("./pr-hold-cli-child.test.support.ts", import.meta.url));
const CLI = fileURLToPath(new URL("../../pulls/pr-hold.ts", import.meta.url));

/** A pull request one repository holds. `closes` are the rows it closes: by number in its own repository (`1300`), or as `owner/repo#number` in another. */
export type HoldPull = { labels?: string[]; comments?: string[]; armed?: boolean; body?: string; closes?: (number | string)[] };
/** A row: in the repository itself by its number (`"1325"`), in another by `owner/repo#number`. */
export type HoldRow = { state?: "OPEN" | "CLOSED"; labels?: string[]; body?: string; comments?: string[] };

export type HoldRepoSpec = {
  pulls?: Record<string | number, HoldPull>;
  rows?: Record<string | number, HoldRow>;
  /** The labels the repository holds: a label added that is not among them is refused as `not found` unless the caller asked for it to be made. Absent: the repository holds every label. */
  repoLabels?: string[];
  /** A write refused with this message, named as the fake notes it (`editHeldPullLabel #9001 add hold:worker-judge`). */
  refuse?: Record<string, string>;
  /** Pull requests GitHub lists as closing a row (`owner/repo#number`) that cannot be read. */
  closingUnread?: Record<string, { number: number; repo: string }[]>;
};

/** `home` is the repository a call that names none is aimed at; `repos` is one fake world for each repository the command may be aimed at. */
export type HoldSpec = { home: string; repos: Record<string, HoldRepoSpec> };

/** The project the command reads its declared repositories from: the first, and each other repository by its key. */
export type HoldProject = { first: string; keyed: Record<string, string> };

export type HoldRepoAfter = { pulls: Record<number, { labels: string[]; comments: string[]; armed: boolean }>; repoLabels: string[] | null; written: string[] };
export type HoldRun = { status: number | null; stdout: string; stderr: string; asked: string[]; repos: Record<string, HoldRepoAfter> };

/**
 * Runs `pr-hold.ts` with `argv` over the fake code host `spec` describes, in the project `project` declares. No `gh` answer is stubbed, so how GitHub words its answers is left to the GitHub plugin's own tests.
 */
export function holdOverFake(project: HoldProject, spec: HoldSpec, ...argv: string[]): HoldRun {
  const dir = mkdtempSync(join(tmpdir(), "pr-hold-fake-"));
  try {
    return runChild(dir, { project, spec }, argv);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The PATH holds no `gh`, so a command that reached for one fails where it stands instead of reaching GitHub.
 * @param dir the temporary home the child runs in
 * @param input the project and the fake world it runs over
 * @param input.project the project the command reads its declared repositories from
 * @param input.spec the fake world of each repository the command may be aimed at
 * @param argv the command line the child runs with
 */
function runChild(dir: string, { project, spec }: { project: HoldProject; spec: HoldSpec }, argv: string[]): HoldRun {
  const out = join(dir, "after.json");
  writeFileSync(join(dir, "spec.json"), JSON.stringify({ ...spec, cli: CLI, out }));
  const result = spawnSync(process.execPath, [CHILD, ...argv], { encoding: "utf8",
    env: { PATH: dir, HOME: dir, PR_HOLD_FAKE_SPEC: join(dir, "spec.json"), ATOMAUT_HOST: declareProject(dir, project) } });
  const after = JSON.parse(readFileSync(out, "utf8")) as Pick<HoldRun, "asked" | "repos">;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, ...after };
}

/**
 * The host's own declaration with `tracker` and `code` replaced, so the keys the test names are declared exactly as the first repository is; returns the host file.
 * @param dir the temporary home the host file is written into
 * @param project the project whose repositories are declared
 * @param project.first the repository the primary key is declared with
 * @param project.keyed each other key, with the repository it is declared with
 */
export function declareProject(dir: string, { first, keyed }: HoldProject): string {
  mkdirSync(join(dir, ".agent-org"), { recursive: true });
  const own = JSON.parse(readFileSync(join(HOME_CHECKOUT, PROJECT_DECLARATION_PATH), "utf8")) as Record<string, unknown>;
  writeFileSync(join(dir, PROJECT_DECLARATION_PATH), JSON.stringify({ ...own, tracker: [{ key: "", repo: first, board: { owner: "a11ign", number: 1 } }],
    code: [{ key: "", repo: first }, ...Object.entries(keyed).map(([key, repo]) => ({ key, repo }))] }));
  const host = join(dir, ".agent-org", "host.json");
  writeFileSync(host, JSON.stringify({ schema: 1, home: dir, binDir: dir, primary: "fx", tool: dir, projects: [{ id: "fx", checkout: dir }] }));
  return host;
}
