// @ts-check
// module: the one question "does this `gh` call carry a blank repository?" (HEY-149), for the places a production `gh` is started
//
// `gh --repo ""` is read as no `--repo` at all, so `gh` aims at the repository of the working directory. A ticket-only host declares no tracker or code repository, so its blank declaration reaches `gh` as exactly that. Node
// builtins only: core's `realExec` asks it, and the github plugin (which imports core's types only) is covered through `deps.exec` without importing it.

/** The flags that name a repository, as `--repo value` or `--repo=value`. */
const REPO_FLAGS = ["--repo", "-R"];

/**
 * Why a `gh` call with `args` and `env` would aim at the working directory's repository for want of a repository, or null when it names one (or none, which is the caller's own choice): `--repo` or `-R` followed by an
 * empty value, an empty `--repo=` or `-R=`, an `api` path that starts `repos//` (a blank owner/name interpolated into `repos/${repo}/...`), or `GH_REPO` set to an empty string.
 */
export function blankRepositoryIn(args: readonly string[], env: Readonly<Record<string, string | undefined>> = {}): string | null {
  if (env.GH_REPO === "") return "GH_REPO is set to an empty repository";
  const blankAt = args.findIndex((arg, at) => REPO_FLAGS.includes(arg) ? args[at + 1] === "" : REPO_FLAGS.some((name) => arg === `${name}=`));
  if (blankAt !== -1) return `${args[blankAt]} names an empty repository`;
  if (args[0] === "api" && args.slice(1).some((arg) => arg.startsWith("repos//"))) return "the api path names an empty repository (`repos//`)";
  return null;
}

/** The refusal a `gh` call with a blank repository is thrown with, without starting `gh`: a throw, because many callers read a failed answer as "unreadable" and carry on. */
export function blankRepositoryRefusal(args: readonly string[], reason: string): Error {
  return new Error(`gh ${args.join(" ")}: REFUSED: ${reason}: a blank repository would aim gh at the repository of the working directory (a ticket-only host declares no tracker or code repository)`);
}
