import type { Fake, GitRunOptions } from "./git-run-fixture.types.ts";


/**
 * A runner for `cliWorktreeGit` and the `run` of `lib/git/worktree-git.ts`. `asked` holds each command as `<directory>: <arguments>`.
 *
 * @param fake what the commands do
 * @param fake.prints what each command prints, nothing by default
 * @param fake.fails the exit status of each command that fails
 */
export function fakeRunner({ prints = () => "", fails = () => undefined }: Fake = {}) {
  const asked: string[] = [];
  const run = (_command: string, arguments_: string[], { cwd }: GitRunOptions): string => {
    const command = arguments_.join(" ");
    asked.push(`${cwd}: ${command}`);
    const status = fails(command);
    if (status !== undefined) throw Object.assign(new Error(`git ${command}: exit ${status}`), { status });
    return prints(command) ?? "";
  };
  return { run, asked };
}
