/** Test support: a failed `herdr` command in the shape `execFileSync` throws one. `wake-spawn-refusal-reason.e2e.test.ts` checks that shape against a real one. */
export const REASON = "unknown model \"gpt-5.6-luna\" for kind codex";

/**
 * The error of a command that exited non-zero having written `stderr`: Node's argv echo on the first line of the message, then what the child wrote.
 * @param stderr what the command wrote to its stderr
 * @param argv the arguments the echo names
 */
export function failedCommand(stderr: string, argv: string[] = ["--session", "org", "agent", "start"]) {
  return Object.assign(new Error(`Command failed: herdr ${argv.join(" ")}\n${stderr}`), { stderr });
}
