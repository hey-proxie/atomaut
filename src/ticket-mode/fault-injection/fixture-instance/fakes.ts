// @ts-check
/** module: the faked tracker, code host, herdr and pull requests of one fixture instance */
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import type { FaultyHerdr } from "../fault-herdr.ts";
import { faultyHerdr } from "../fault-herdr.ts";
import { pullWorld } from "../fault-pulls.ts";
import type { CodeHostWithRerunRuns, FakesInput } from "../fixture-instance.types.ts";
import { codeHostPurposes, recordWrites, trackerPurposes } from "../write-ledger.ts";
import type { ExternalWrite, PullAnswers } from "../write-ledger.types.ts";
import { removedOnThrow } from "./throwaway-host.ts";

export function fixtureFakes({ keys, chosen, files }: FakesInput) {
  const tracker = createFakeTracker(keys.map((key) => fakeTicket(key)));
  const source = removedOnThrow(files.dir, () => chosen?.build(files.settings) ?? tracker);
  const herdr: FaultyHerdr = faultyHerdr();
  const serviceStarts: number[] = [];
  const { codeHost, codeHostCannotRerunRuns } = fixtureCodeHost();
  const pulls = pullWorld(codeHost, chosen ?? tracker);
  const writes = writesOf(source, codeHost, pulls);
  const queued = chosen === undefined ? keys.map((key) => fakeTicket(key)) : [];
  return { tracker, source, writes, herdr, serviceStarts, codeHost, codeHostCannotRerunRuns, pulls, queued };
}

/**
 * The record of every write the board makes to the tracker it reads and to the code host.
 * @param source the tracker the board reads
 * @param codeHost the code host the board reads
 * @param pulls what the record reads of the fixture's pull requests
 */
function writesOf(source: object, codeHost: object, pulls: PullAnswers): ExternalWrite[] {
  const writes: ExternalWrite[] = [];
  recordWrites(source, trackerPurposes(), writes);
  recordWrites(codeHost, codeHostPurposes(pulls), writes);
  return writes;
}

function fixtureCodeHost() {
  const codeHost = createFakeCodeHost("fixture-worker");
  const codeHostCannotRerunRuns = (): void => {
    delete (codeHost as CodeHostWithRerunRuns).rerunRuns;
  };
  return { codeHost, codeHostCannotRerunRuns };
}
