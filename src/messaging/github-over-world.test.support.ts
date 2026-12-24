import { substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { FakeRowsWorld } from "../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../plugins/fakes/watched-rows.test.support.ts";
import { createGhReader } from "./watch/watch.ts";

export type RestDocuments = Record<string, unknown>;

/**
 * The fake's operations ignore the `run` the reader hands them; the plugin's own tests hold how `gh api <path>` is built and read.
 * The host is put back before every read, so two of these can live in one case.
 * @param documents the REST documents to seed, by exact path; an `Error` is a read GitHub refuses for that path
 * @param seed fills the rest of the fake code host's world
 */
export function githubOverWorld(documents: RestDocuments = {}, seed: (world: FakeRowsWorld) => void = () => undefined) {
  const { host, hold } = seededFakeHost(documents, seed);
  const watched = watchedRows(host);
  const reader = createGhReader();
  substituteCodeHost(watched.host);
  return {
    world: host.rowsWorld,
    hold,
    api: (path: string): Promise<any> => { substituteCodeHost(watched.host); return reader.api(path); },
    get calls(): string[] { return watched.calls.filter(({ op }) => op === "restGetAsync").map(({ request }) => request.path as string); },
  };
}

function seededFakeHost(documents: RestDocuments, seed: (world: FakeRowsWorld) => void) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = "example/project";
  const seeded = host.rowsWorld.reports.messaging.rest;
  const hold = (more: RestDocuments): void => { for (const [path, document] of Object.entries(more)) seeded.set(path, document); };
  hold(documents);
  seed(host.rowsWorld);
  return { host, hold };
}
