// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: mark or query whether this checkout is the fleet-driving primary, which the hooks read
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";

const KEY = "a11y.primaryCheckout";

/**
 * The hooks refuse commits in the marked checkout and keep it detached at origin/main, because `assertFleetRunsThisCheckout` hashes the working tree and every worktree's `node_modules` resolves through the primary's `dist`.
 * Setting the mark is a deliberate act for one machine, never something provisioning infers, and `pnpm run doctor` reports an unmarked checkout because "unmarked" and "safe" must not read the same.
 */
function main() {
  refuseUnknownFlags(["--set", "--unset"], { entry: import.meta.url, command: "mark-primary-checkout" });
  const set = process.argv.includes("--set");
  const unset = process.argv.includes("--unset");
  if (set && unset) refuseBothFlags();
  if (set) execFileSync("git", ["config", "--local", KEY, "true"], { env: sandboxGitEnvironment() });
  if (unset) unsetMark();
  reportMark();
}

function refuseBothFlags() {
  process.stderr.write("mark-primary-checkout: --set and --unset together say nothing. Pick one.\n");
  process.exit(2);
}

function unsetMark() {
  try {
    execFileSync("git", ["config", "--local", "--unset", KEY], { env: sandboxGitEnvironment() });
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // `--unset` on an absent key exits 5, which is the state being asked for
  }
}

function reportMark() {
  const linked = isLinkedWorktree();
  const marked = isMarked() && !linked;
  if (linked) {
    process.stdout.write(linkedWorktreeReport());
    return;
  }
  process.stdout.write(marked ? markedReport() : unmarkedReport());
}

function linkedWorktreeReport(): string {
  return "This is a LINKED WORKTREE, so it is never the primary — even though it shares\n"
    + "  `.git/config` with the checkout it was created from and inherits the mark from there.\n"
    + "  The hooks require BOTH the mark and a real `.git` directory, and so does this.\n";
}

function markedReport(): string {
  return `This checkout IS marked as the primary (${KEY}=true).\n`
    + "  `pre-commit` refuses commits here and `post-checkout` keeps it detached at origin/main.\n";
}

function unmarkedReport(): string {
  return `This checkout is NOT marked as the primary (${KEY} unset).\n`
    + "  The primary-checkout guards are INERT here. That is correct for a worktree, the lab, a worker\n"
    + "  or a colleague's clone — and wrong for the machine that drives the fleet.\n"
    + "  Mark it with:  pnpm run primary:mark --set\n";
}

/**
 * Whether this is a LINKED WORKTREE — where `.git` is a file (`gitdir: ...`) rather than a directory.
 *
 * A linked worktree SHARES `.git/config` with the repository it was created from, so `isMarked()` is true
 * in every worktree off a marked primary. Reporting "this checkout IS the primary" there would be wrong,
 * and it would disagree with the hooks, which require both conditions.
 *
 * Found by reading this command's own output in a worktree, after the full suite was green — the tests
 * pin the HOOK's decision and nothing compared this script's answer to it. Two spellings of one decision,
 * which is the fact-stated-twice shape in the command written to explain the decision.
 */
function isLinkedWorktree() {
  try {
    const top = execFileSync("git", ["rev-parse", "--show-toplevel"],
      { encoding: "utf8", env: sandboxGitEnvironment() }).trim();
    return !statSync(`${top}/.git`).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Whether this checkout carries the mark. Absent config is `false`, never an error.
 *
 * The mark lives in `git config --local`, which is never cloned or pulled: that is why this is a command rather than a file in the tree.
 * The git environment is scrubbed, since an inherited `GIT_DIR` would read or set the mark on a different checkout.
 */
export function isMarked() {
  try {
    return execFileSync("git", ["config", "--local", "--get", KEY], { encoding: "utf8", env: sandboxGitEnvironment() }).trim() === "true";
  } catch {
    return false;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
