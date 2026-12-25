/**
 * The ticket-mode hook's gate on a worker's push: `check:changed` passed on the tree it sends (HEY-137).
 *
 * The brief told a worker to run `check:changed` before it pushed, and nothing checked that it had: a push went out with a lint error in a file it changed. The gate holds a push in a repository whose root
 * `package.json` has a `check:changed` script until the stamp that command leaves (`lib/check-stamp.ts`) names the tree of `HEAD`. A repository with no such script is never held.
 *
 * It fails open, out loud, when it cannot tell what is pushed (no directory, no git there, a manifest it cannot parse), as the hook does for what it cannot read. A stamp it cannot read is no stamp, and refuses.
 *
 * The gate asks git two things through {@link CheckGit}, so its tests can answer them without a repository.
 *
 * @module
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkRefusal, gitOutput, readStamp, stampRefusal } from "../../lib/check-stamp.ts";
import { pushesOf } from "../shell-reading/git-commands.ts";

/** What the gate found: why the call is refused, or null when it may run, and what to say about the pushes it let through unchecked. */
export type CheckGate = Readonly<{ refusal: string | null; notes: readonly string[] }>;

/** One push as judged: its refusal or null, or why it could not be judged. */
type PushCheck = Readonly<{ refusal: string | null; unchecked?: string }>;

/** Why a push from the repository at `root` is refused, or null. */
type RefusalIn = (root: string) => string | null;

type Manifest = { scripts?: Record<string, unknown> } | null;

/** What the gate asks of git. Each THROWS when git cannot answer, with what git said. */
export type CheckGit = Readonly<{
  /** The root of the repository that holds `directory`. */
  rootOf: (directory: string) => string;
  /** The tree of the commit at `HEAD` of the repository at `root`. */
  headTreeOf: (root: string) => string;
}>;

export const cliCheckGit: CheckGit = {
  rootOf: (directory) => gitOutput(directory, ["rev-parse", "--show-toplevel"]),
  headTreeOf: (root) => gitOutput(root, ["rev-parse", "HEAD^{tree}"]),
};

let git = cliCheckGit;

/** Puts `given` where the gate asks git, for a test; `null` puts the real git back. */
export function substituteCheckGit(given: CheckGit | null): void {
  git = given ?? cliCheckGit;
}

/** The gate for a Bash `command` run in `cwd`. A command with no push is let through unread. */
export function checkGate(command: string, cwd: string | undefined): CheckGate {
  const checks = pushesOf(command, cwd).map(({ directory, afterCommit }) => checkPush(directory, afterCommit ? commitRefusal : headRefusal));
  const notes = checks.flatMap(({ unchecked }) => (unchecked === undefined ? [] : [`ticket:hook: ${unchecked}, so this push is ALLOWED without the check:changed gate.`]));
  return { refusal: checks.find(({ refusal }) => refusal !== null)?.refusal ?? null, notes: [...new Set(notes)] };
}

const commitRefusal: RefusalIn = () => checkRefusal("this command makes a commit, which the check cannot have seen");

const headRefusal: RefusalIn = (root) => stampRefusal(readStamp(root), git.headTreeOf(root));

/** Judge the push that runs in `directory` with `refusalIn`, when the repository there has the command. */
function checkPush(directory: string | undefined, refusalIn: RefusalIn): PushCheck {
  return directory === undefined ? { refusal: null, unchecked: "the call names no directory" } : checkRepository(directory, refusalIn);
}

/** Judge the push from the repository that holds `directory` with `refusalIn`, saying why when git or its manifest cannot be read. */
function checkRepository(directory: string, refusalIn: RefusalIn): PushCheck {
  try {
    return { refusal: heldRefusal(directory, refusalIn) };
  } catch (err) {
    return { refusal: null, unchecked: `could not read the repository at ${directory} (${String((err as Error).message).split("\n")[0]})` };
  }
}

/** What `refusalIn` says of the repository that holds `directory`, or null when it has no `check:changed`. */
function heldRefusal(directory: string, refusalIn: RefusalIn): string | null {
  const root = git.rootOf(directory);
  return typeof readManifest(root)?.scripts?.["check:changed"] === "string" ? refusalIn(root) : null;
}

/** The manifest at `root`, or null when there is none; one that cannot be parsed throws, which lets the push through out loud. */
function readManifest(root: string): Manifest {
  try {
    return JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Manifest;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}
