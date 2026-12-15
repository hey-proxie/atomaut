/**
 * A HOST THAT DECLARES NO `stateDir`, for a test that gives a child its own `HOME` to hold the org's state.
 *
 * The host the runner lays declares one (`test-host.ts`, HEY-96), and a declared `stateDir` wins over `HOME`: a child that inherits that host shares
 * the run's one state directory with every other test, whatever `HOME` it was given.
 *
 * no-token: none -- reads a host file and writes a copy of it to a temporary directory; nothing here reaches `gh`, `herdr` or `git`
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDirForFile } from "./tmp-fixture.ts";

/**
 * A copy of the host file `source`, by default the one this process runs under, that declares no `stateDir`: what a child's `AGENT_ORG_HOST` names so
 * that its state is under its `HOME`.
 */
export function hostWithoutStateDir(source: string = process.env.AGENT_ORG_HOST ?? ""): string {
  const path = join(tmpDirForFile("host-without-state-dir-"), "host.json");
  writeFileSync(path, JSON.stringify(withoutStateDir(readFileSync(source, "utf8"))));
  return path;
}

/** `hostJson` with its `stateDir` taken out and every other field as it was. */
export function withoutStateDir(hostJson: string): Record<string, unknown> {
  const host = JSON.parse(hostJson) as Record<string, unknown>;
  delete host.stateDir;
  return host;
}
