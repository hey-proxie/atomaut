/**
 * module: doctor's row for a settings folder under git whose `project.json` changed and was not committed (HEY-74)
 *
 * A TEST RUN OVERWROTE THE LIVE `project.json` AND NOTHING NOTICED for a day, until `host:install` rendered every unit from it. The settings folder was a
 * git repository the whole time, so the overwrite was there to read at the next doctor run.
 *
 * IT WARNS AND DOES NOT FAIL: a person may be mid-edit, and a failing row would block repairs and updates over a normal state. It has no repair, because
 * only a person can say whether the change is theirs.
 */
import { sandboxGitEnv } from "../lib/git-env.ts";
import { realExecAsync } from "../plugins/real-seams.ts";
import type { Check } from "./doctor.ts";

/** Runs `git` with `args` in `root` and answers its exit status and output, without holding the event loop: the board reads the doctor's figures on its own thread. */
export type GitRead = (root: string, args: readonly string[]) => Promise<Readonly<{ status: number | null; stdout: string }>>;

/** `git` itself, run in `root` with `args`, and with no `GIT_*` variable of a hook's that would point it at another repository. */
export const realGit: GitRead = (root, args) => {
  const scrubbed = sandboxGitEnv();
  return realExecAsync("git", ["-C", root, ...args], { withoutEnv: Object.keys(process.env).filter((name) => !(name in scrubbed)) });
};

/** The declaration's path under a settings root: `project-config.ts`'s `PROJECT_DECLARATION_PATH`, not imported, because doctor runs on a machine that declares no project. */
const DECLARATION = ".agent-org/project.json";

type SettingsRoot = Readonly<{ id: string; root: string }>;

/** One row per project of the host file `hostText` whose settings folder keeps `project.json` under `git`. */
export async function uncommittedSettingsChecks(hostText: string | null, git: GitRead): Promise<Check[]> {
  const rows = await Promise.all(settingsRoots(hostText).map((project) => settingsRow(project, git)));
  return rows.flat();
}

/** Each project of `hostText` with the folder its settings are read from. A host file that does not parse names none: the host file's row already says so. */
function settingsRoots(hostText: string | null): SettingsRoot[] {
  try {
    const { projects = [] } = JSON.parse(hostText ?? "{}") as { projects?: Array<{ id?: unknown; settings?: unknown; checkout?: unknown }> };
    return projects.flatMap(({ id, settings, checkout }) => {
      const root = settings ?? checkout;
      return typeof id === "string" && typeof root === "string" ? [{ id, root }] : [];
    });
  } catch {
    return [];
  }
}

/**
 * The row for the project `id` at `root`, asked of `git`: none when `root` is in no work tree, or git neither tracks its `project.json` nor shows it as
 * new. `--no-optional-locks`: a diagnosis writes nothing, not even the index's refreshed stat data.
 */
async function settingsRow({ id, root }: SettingsRoot, git: GitRead): Promise<Check[]> {
  const name = `settings ${id}`;
  if ((await git(root, ["rev-parse", "--is-inside-work-tree"])).stdout.trim() !== "true") return [];
  const read = await git(root, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--", DECLARATION]);
  if (read.status !== 0) return [warning(name, "git could not say whether project.json is committed", `run \`git -C ${root} status\``)];
  if (read.stdout.trim() !== "") return [uncommitted(name, root, read.stdout)];
  const tracked = await git(root, ["ls-files", "--error-unmatch", "--", DECLARATION]);
  return tracked.status === 0 ? [passing(name)] : [];
}

/** The warning called `name` for the change `status` shows under `root`. A file never committed (untracked, or only added) has nothing to be restored from. */
function uncommitted(name: string, root: string, status: string): Check {
  const fix = /^(\?\?|A)/.test(status)
    ? `read ${root}/${DECLARATION}, then commit it with \`git -C ${root} add ${DECLARATION} && git -C ${root} commit\``
    : `\`git -C ${root} diff HEAD -- ${DECLARATION}\`, then commit it or restore it with \`git -C ${root} checkout HEAD -- ${DECLARATION}\``;
  return warning(name, "settings changed and not committed: review with git diff", fix);
}

/** An `ok` row called `name`. */
function passing(name: string): Check {
  return { name, ok: true, detail: "project.json is committed", fix: null };
}

/** A warning called `name`, saying `detail`, with what to do in `fix`. */
function warning(name: string, detail: string, fix: string): Check {
  return { name, ok: true, detail, fix, warning: true };
}
