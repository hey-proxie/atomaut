/**
 * The public path the receiver is served at: waiting for the exposure, then serving or removing that one path and reading it back.
 */

import { homedir } from "node:os";

import type { ChangeFunnelDependencies, ChangeTunnelDependencies, FailureOfInput, Mount, WaitDependencies } from "../event-tunnel.types.ts";
import { hostFilePath, instanceHostFilePath } from "../install/paths.ts";
import type { Exposure } from "../plugins/contracts/exposure.types.ts";
import { EventTunnelFailureError, refusal } from "./failure.ts";

const MS_PER_SECOND = 1000;

/** The one HTTPS port Funnel serves, which the event feed's public address is on. */
const FUNNEL_PORT = 443;

/**
 * The path the receiver is served at: `events.publicUrl`'s.
 * @param mount the receiver's public address and its loopback port
 * @param mount.publicUrl the public address of the event feed
 */
const pathOf = ({ publicUrl }: Mount): string => new URL(publicUrl).pathname;

/** How long `up` waits for the exposure to be ready, and how often it looks: the unit allows 60 s to start. */
export const READY_WAIT_MS = 45_000;

export const READY_POLL_MS = 3000;

/**
 * `up` or `down` as the unit runs it: `up` first refuses an exposure that serves nothing to the internet, naming the host files read, and waits for the exposure to be ready; then {@link changeFunnel}.
 * @param command `up` to serve the path, `down` to take it off the internet
 * @param mount the receiver's public address and its loopback port
 * @param dependencies the output, the sleep, the exposure and the environment
 * @param dependencies.out where each line of output goes
 * @param dependencies.sleep waits between polls
 * @param dependencies.exposure the exposure the path is served through
 * @param dependencies.env the process environment
 * @param dependencies.home the home directory, where the host files are
 */
export async function changeTunnel(command: "up" | "down", mount: Mount, dependencies: ChangeTunnelDependencies): Promise<void> {
  const { out, sleep, exposure, env: environment, home = homedir() } = dependencies;
  if (command === "up") {
    if (exposure.ports() === null) throw loopbackOnly(environment, home);
    await waitUntilReady(exposure, { out, sleep });
  }
  changeFunnel(command, mount, { out, exposure });
}

/**
 * Moves the path to the state `command` names, or says it is already there. Throws when the state afterwards is not the one asked for, so a refused change is never reported as done.
 * It reads the path first and changes nothing when it already has the state asked for: tailscaled refuses a non-root change while the serve config holds a file-path handler, and the node's trace pages are one.
 * It touches one path on port 443 and never resets the exposure or runs an unscoped `off`, since the node's other serve mounts are not this file's.
 * @param command `up` to serve the path, `down` to take it off the internet
 * @param mount the receiver's public address and its loopback port
 * @param dependencies the output and the exposure
 * @param dependencies.out where each line of output goes
 * @param dependencies.exposure the exposure the path is served through
 */
export function changeFunnel(command: "up" | "down", mount: Mount, dependencies: ChangeFunnelDependencies): void {
  const { out, exposure } = dependencies;
  const isWanted = command === "up";
  const path = pathOf(mount);
  if (isPathServed(exposure, mount) === isWanted) return void out(`${path} is already ${isWanted ? "served" : "off"}${!isWanted && exposure.ports() === null ? " as far as this exposure can tell (it serves on loopback only: a path an earlier exposure opened is that exposure's to remove)" : ""}: nothing to change`);
  out(`${isWanted ? "serve" : "unserve"} ${path} on port ${FUNNEL_PORT}, open to the internet`);
  const result = isWanted ? exposure.serve(FUNNEL_PORT, mount.port, { path, funnel: true }) : exposure.unserve(FUNNEL_PORT, { path, funnel: true, local: mount.port });
  if (result.status !== 0) throw failureOf({ exposure, command, path, why: result.refusal ?? (result.stderr || `exit ${result.status}`) });
  if (isPathServed(exposure, mount) !== isWanted) {
    throw new EventTunnelFailureError(`the exposure returned and ${path} is still ${isWanted ? "NOT served" : "served"}: what it holds at the path says so`);
  }
}

/**
 * What a refusal to serve the path means: an exposure that serves nothing cannot reach the internet, and any other has its own reason.
 * @param failure the refused change
 * @param failure.exposure the exposure that refused
 * @param failure.command `up` or `down`, the change that was refused
 * @param failure.path the path the change was for
 * @param failure.why the exposure's own reason
 */
function failureOf({ exposure, command, path, why }: FailureOfInput): EventTunnelFailureError {
  if (exposure.ports() === null) return new EventTunnelFailureError(`the events tunnel needs an exposure that serves to the internet: ${why}`);
  return new EventTunnelFailureError(`the exposure could not ${command === "up" ? "serve" : "remove"} ${path}: ${why}`);
}

/**
 * Whether the exposure holds the receiver's loopback port at the funnel path AND has the port open to the internet (the exposure's internet is per port, not per path).
 * @param exposure the exposure to ask
 * @param mount the receiver's public address and its loopback port
 */
export function isPathServed(exposure: Pick<Exposure, "portState">, mount: Mount): boolean {
  const state = exposure.portState(FUNNEL_PORT, mount.port, { path: pathOf(mount) });
  return state.kind === "ours" && state.funnel;
}

/**
 * Wait until the exposure says it can serve (tailscaled running, with a name), looking every {@link READY_POLL_MS}. Throws, with the exposure's last reason, when it is not ready within {@link READY_WAIT_MS}.
 * The unit's `After=tailscaled.service` orders against nothing in a user manager, so `up` waits for tailscaled to have a name rather than trust that order.
 * @param exposure the exposure to ask
 * @param dependencies the output and the sleep
 * @param dependencies.out where each line of output goes
 * @param dependencies.sleep waits between polls
 */
export async function waitUntilReady(exposure: Pick<Exposure, "readiness">, dependencies: WaitDependencies): Promise<void> {
  for (let waited = 0; ; waited += READY_POLL_MS) {
    if (await isReadyNow(exposure, dependencies, waited)) return;
  }
}

async function isReadyNow(exposure: Pick<Exposure, "readiness">, dependencies: WaitDependencies, waited: number): Promise<boolean> {
  const why = exposure.readiness();
  if (why === null) return true;
  if (waited >= READY_WAIT_MS) throw new EventTunnelFailureError(`the exposure was not ready after ${READY_WAIT_MS / MS_PER_SECOND} s: ${why}`);
  if (waited === 0) dependencies.out(`the exposure is not ready (${why}): waiting up to ${READY_WAIT_MS / MS_PER_SECOND} s`);
  await dependencies.sleep(READY_POLL_MS);
  return false;
}

/**
 * The refusal of a host whose exposure serves nothing to the internet, naming the host files that were read: this process's, and the instance's when it is another file.
 * @param environment the process environment, which names the host file
 * @param home the home directory the host files are under
 */
function loopbackOnly(environment: NodeJS.ProcessEnv, home: string): EventTunnelFailureError {
  const mine = hostFilePath(environment, home);
  const instance = instanceHostFilePath(environment, home);
  const files = mine === instance ? mine : `${mine} and the instance's ${instance}`;
  return refusal(`the events tunnel needs an exposure that serves to the internet: ${files} name no exposure but local, which serves on loopback only. Set tickets.providers.exposure.provider to tailscale in the instance's host file`);
}
