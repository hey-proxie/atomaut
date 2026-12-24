/**
 * TEST SUPPORT: a runner that starts no program. It records what was asked, fails the commands a test names with an exit status, and prints the rest.
 */
type Fake = { prints?: (command: string) => string | undefined; fails?: (command: string) => number | undefined; };

/**
 * A runner for `cliWorktreeGit` and the `run` of `lib/worktree-git.ts`. `asked` holds each command as `<directory>: <arguments>`.
 *
 * @param fake what the commands do
 * @param fake.prints what each command prints, nothing by default
 * @param fake.fails the exit status of each command that fails
 */
export function fakeRunner({ prints = () => "", fails = () => undefined }: Fake = {}) {
  const asked: string[] = [];
  const run = (_cmd: string, args: string[], { cwd }: { cwd: string; }): string => {
    const command = args.join(" ");
    asked.push(`${cwd}: ${command}`);
    const status = fails(command);
    if (status !== undefined) throw Object.assign(new Error(`git ${command}: exit ${status}`), { status });
    return prints(command) ?? "";
  };
  return { run, asked };
}
