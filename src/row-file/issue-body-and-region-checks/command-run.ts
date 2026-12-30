/**
 * The runner a filing's `gh` calls go through; a test hands in its own.
 */
import { execFileSync } from "node:child_process";

export const defaultRun = (command: string, arguments_: string[]): string => execFileSync(command, arguments_, { encoding: "utf8" });
