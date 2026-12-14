/**
 * HEY-77: a test that runs a program the machine lacks skips and names it, and on CI it fails instead. ai-server has no `jq` and GitHub's runner has one, so
 * the tests that run it were red on the one machine and green on the other, and a worker there could not tell its own failures from those.
 */
import { findOnPath } from "../suite-slots.ts";

/**
 * The `skip` option of a test that runs `name`: `false` when it is on `PATH`, else the reason, which names it and `why` the test needs it.
 *
 * @throws {Error} when the program is missing on a GitHub runner: CI is the gate, and a runner image that dropped it must not lose these tests quietly
 */
export function skipUnlessProgram(name: string, why: string): string | false {
  if (findOnPath(name, process.env.PATH) !== null) return false;
  if (process.env.GITHUB_ACTIONS === "true") throw new Error(`${name} is not on PATH on this CI runner, and these tests need it: ${why}`);
  return `needs \`${name}\` on PATH, which this machine lacks: ${why}`;
}
