/** Test support: what the end-to-end files that stop a quiet throwaway board wait for first. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Whether the stand-in's log `name` in `directory` says it was called with `words`. */
export const wasCalled = (directory: string, name: string, words: string): boolean => existsSync(join(directory, name)) && readFileSync(join(directory, name), "utf8").includes(words);

/**
 * Whether the reads of the host that the judging pass starts, and does not wait for, have all begun: a board stopped before then has started fewer programs, by as many as the machine was slow.
 * @param directory the throwaway folder, which holds the stand-ins' logs
 */
export const haveHostReadsBegun = (directory: string): boolean => wasCalled(directory, "gh.log", "actions/artifacts?name=board-reading") && wasCalled(directory, "gh.log", "per_page=100&event=schedule") && wasCalled(directory, "systemctl.log", "list-units --state=failed");
