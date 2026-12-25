/**
 * Whether a read of `main` ran against `main`: the base ref must be the head GitHub has now, in a checkout of this project. A refusal says
 * which of the two it is, a stale checkout or another repository's, because the two have different remedies.
 */
import { rows } from "../plugins/rows.ts";
import type { BaseCheck, BaseWhy, OriginOrReason, Run } from "./base-freshness.types.ts";

/**
 * The code host's own runner, with the buffer a window of `main`'s commits needs: what the operations below are run on.
 * @param commandArguments the arguments of one code host call
 */
export const hostRun: Run = (commandArguments) => rows().runnerWith({ maxBuffer: 256 * 1024 * 1024 })(commandArguments);

/**
 * A READ AGAINST A STALE BASE IS NOT A READING (#3096). `base` is a ref in the checkout that ran the gate, and the tick's
 * `primary:update` is `ExecStartPre=-`, so a failed update is ignored and the log is read as of whenever it last worked,
 * while the logins come live. Throws, naming both shas, when `base` is not the head `main` has now -- and says whether the
 * checkout is behind or is not the project's at all (#3363: the tick ran git in the tool's checkout, and "stale" was false).
 * @param options what the check compares
 * @param options.git runs a `git` command in the checkout
 * @param options.repo the repository whose `main` is live
 * @param options.base the ref the read was made from
 */
export function assertBaseIsLive({ git, repo, base }: BaseCheck) {
  const local = git(["rev-parse", base]).trim();
  const live = rows().mainShaOf({ repo, run: hostRun });
  if (local !== live) throw new Error(whyNotLive({ git, repo, base, local, live }));
}

/**
 * WHY a base is not main's head, which is two different facts with two different remedies (#3363): the checkout is the
 * project's and BEHIND (update it), or it is ANOTHER REPOSITORY's (point the read at the project's). Told apart by the
 * checkout's `origin`; one that cannot be read says so and claims neither.
 * @param options what the check compares
 * @param options.git runs a `git` command in the checkout
 * @param options.repo the repository whose `main` is live
 * @param options.base the ref the read was made from
 * @param options.local the base ref's sha
 * @param options.live main's sha on GitHub
 */
function whyNotLive({ git, repo, base, local, live }: BaseWhy): string {
  const seen = `the base ref ${base} is ${local} but main is ${live} on GitHub`;
  const remote = originOrReason(git);
  if ("reason" in remote) {
    return `${seen}: this checkout is stale, or it is not ${repo}'s (its origin could not be read: ${remote.reason}), so the log it reads is not main's`;
  }
  if (!namesRepository(remote.origin, repo)) {
    return `${seen}: the checkout this read ran git in is ${remote.origin}, not ${repo}, so the log it reads is another repository's. It is not stale; it is the wrong checkout`;
  }
  return `${seen}: this checkout is stale, so the log it reads is not main's`;
}

function originOrReason(git: Run): OriginOrReason {
  try {
    return { origin: git(["remote", "get-url", "origin"]).trim() };
  } catch (error) {
    return { reason: Error.isError(error) ? error.message.split("\n", 1)[0] : String(error) };
  }
}

/**
 * Whether a remote URL names `repo` (`https://github.com/o/r.git`, `git@github.com:o/r`): the LAST two path segments, so `o/r-fork` and `x/o/r` are other repositories.
 * @param url the remote's URL
 * @param repository the repository's name, `owner/name`
 */
function namesRepository(url: string, repository: string) {
  const escaped = RegExp.escape(repository);
  return new RegExp(String.raw`(?:^|[/:])${escaped}(?:\.git)?/?$`, "i").test(url.trim());
}
