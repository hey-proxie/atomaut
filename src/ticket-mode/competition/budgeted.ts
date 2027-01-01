/**
 * A program of the stage started under `atomaut budget run`, which waits until the host can take it: two builders run side by side only where the host holds both.
 */
import { join } from "node:path";

import type { Launch } from "../../ticket-eval/run/run.types.ts";
import type { BudgetHost } from "./stage.types.ts";

/** What `budget run` reads to find the board and start a program, which a sandbox's own empty environment does not hold. */
const NEEDED = ["PATH", "HOME", "XDG_RUNTIME_DIR"];

/**
 * `launch` under the host's budget. The program gets the environment it was to have: only the board's own host file is put back for `budget run`
 * itself, and taken away again before the program starts. PURE.
 * @param host the checkout `budget run` is in, and the environment the stage started with
 * @param host.toolRoot the checkout
 * @param host.env the environment
 */
export const budgeted = ({ toolRoot, env }: BudgetHost) => (launch: Launch): Launch => {
  const needed = Object.fromEntries(NEEDED.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]])));
  const boards = env.ATOMAUT_HOST === undefined ? {} : { ATOMAUT_HOST: env.ATOMAUT_HOST };
  const programs = launch.env.ATOMAUT_HOST === undefined ? ["-u", "ATOMAUT_HOST"] : [`ATOMAUT_HOST=${launch.env.ATOMAUT_HOST}`];
  const its = Object.fromEntries(Object.entries(launch.env).filter(([name]) => name !== "ATOMAUT_HOST"));
  return {
    ...launch,
    program: process.execPath,
    args: [join(toolRoot, "src", "bin.ts"), "budget", "run", "--name=competition", "--", "/usr/bin/env", ...programs, launch.program, ...launch.args],
    env: { ...needed, ...its, ...boards },
  };
};
