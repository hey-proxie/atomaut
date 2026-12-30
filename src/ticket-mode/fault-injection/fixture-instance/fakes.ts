// @ts-check
/** module: the faked tracker, code host, herdr and pull requests of one fixture instance */
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import type { FaultyHerdr } from "../fault-herdr.ts";
import { faultyHerdr } from "../fault-herdr.ts";
import { pullWorld } from "../fault-pulls.ts";
import type { CodeHostWithRerunRuns, FakesInput } from "../fixture-instance.types.ts";
import { removedOnThrow } from "./throwaway-host.ts";

export function fixtureFakes({ keys, chosen, files }: FakesInput) {
  const tracker = createFakeTracker(keys.map((key) => fakeTicket(key)));
  const source = removedOnThrow(files.dir, () => chosen?.build(files.settings) ?? tracker);
  const herdr: FaultyHerdr = faultyHerdr();
  const serviceStarts: number[] = [];
  const { codeHost, codeHostCannotRerunRuns } = fixtureCodeHost();
  const pulls = pullWorld(codeHost, chosen ?? tracker);
  const queued = chosen === undefined ? keys.map((key) => fakeTicket(key)) : [];
  return { tracker, source, herdr, serviceStarts, codeHost, codeHostCannotRerunRuns, pulls, queued };
}

function fixtureCodeHost() {
  const codeHost = createFakeCodeHost("fixture-worker");
  const codeHostCannotRerunRuns = (): void => {
    delete (codeHost as CodeHostWithRerunRuns).rerunRuns;
  };
  return { codeHost, codeHostCannotRerunRuns };
}
