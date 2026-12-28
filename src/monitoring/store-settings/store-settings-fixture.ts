/**
 * The `docker` of `store-settings.host.test.ts`: the real one, on a project of the test's own in place of the installed store's. It needs Docker.
 * @module
 */
import { execFileSync } from "node:child_process";

import { PROJECT } from "../install-program.ts";
import type { StoreSettingsSeams } from "./store-settings.types.ts";

const project = `${PROJECT}-settings-test-${process.pid}`;
const state = { isStarted: false };

/**
 * Runs `docker` as the store's settings are applied, on the throwaway project and with `ports` in the environment.
 * @param ports the variables that give the compose file its ports
 */
export function throwawayDocker(ports: Readonly<Record<string, string>>): StoreSettingsSeams["docker"] {
  return (commandArguments) => {
    state.isStarted = true;
    const renamed = commandArguments.map((word) => (word === PROJECT ? project : word));
    return execFileSync("docker", renamed, { encoding: "utf8", env: { ...process.env, ...ports }, stdio: "pipe" });
  };
}

/** Takes the throwaway store down, its volumes too, when one was started. */
export function removeStore(): void {
  if (state.isStarted) execFileSync("docker", ["compose", "--project-name", project, "down", "--volumes"], { stdio: "ignore" });
}
