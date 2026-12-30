/** A repair made from what does it, an `atomaut` command, a program or a function, and the line a failed one is said with. */
import type { ExecResult } from "../../../plugins/manifest/dependencies.types.ts";
import type { RepairRuns } from "../../../plugins/manifest/doctor.types.ts";
import type { RepairProgram, RepairSeams, RepairWork, Runnable } from "../doctor-repair.types.ts";

/**
 * The first line of what a repair threw: the line it is said with.
 * @param error what the repair threw, of any kind
 */
export const messageOf = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0];

/**
 * A repair that runs `atomaut <commandArguments>`: ok when it exits 0, else the first line it printed.
 * @param seams the seams the repair runs its program through
 * @param commandArguments the arguments after `atomaut`
 * @param runs the kind of run the repair starts, when it starts one
 */
export function agentOrgRepair(seams: RepairSeams, commandArguments: readonly string[], runs?: RepairRuns): Runnable {
  const command = `atomaut ${commandArguments.join(" ")}`;
  return {
    says: `run \`${command}\``, ...(runs !== undefined && { runs }),
    run: async () => {
      const result = await seams.agentOrg(commandArguments);
      return result.status === 0 ? { ok: true, line: `\`${command}\` ran` } : { ok: false, line: `\`${command}\` failed: ${firstLineOf(result)}` };
    },
  };
}

/**
 * The first line of what a program printed, or its exit status: what a repair line quotes of a program that failed.
 * @param result the program's exit status and what it printed
 */
export function firstLineOf(result: ExecResult): string {
  return (result.stderr || result.stdout).trim().split("\n", 1)[0] || `exit ${result.status ?? result.signal ?? "unknown"}`;
}

/**
 * A repair that runs `file args` (in `cwd`): ok when it exits 0, else the first line it printed.
 * @param seams the seams the repair runs its program through
 * @param target the program to run
 * @param target.file the program to run
 * @param target.args its arguments
 * @param target.cwd the folder it runs in, when given
 */
export function programRepair(seams: RepairSeams, { file, args, cwd }: RepairProgram): Runnable {
  const command = [file, ...args].join(" ");
  return {
    says: `run \`${command}\``,
    run: async () => {
      const result = await seams.run(file, args, cwd);
      return result.status === 0 ? { ok: true, line: `\`${command}\` ran` } : { ok: false, line: `\`${command}\` failed: ${firstLineOf(result)}` };
    },
  };
}

/**
 * A repair from a function that may throw: its throw is the failed line.
 * @param says the line the repair is said with before it runs
 * @param work the function that does the repair, answering its line or throwing
 */
export function guardedRepair(says: string, work: RepairWork): Runnable {
  return {
    says,
    run: async () => {
      try {
        return { ok: true, line: await work() };
      } catch (error) {
        return { ok: false, line: messageOf(error) };
      }
    },
  };
}
