// @ts-check
import type { Concern } from "./concerns.ts";
import { CONCERNS } from "./concerns.ts";
import { CODE_HOST_CONTRACT_VERSION, EXPOSURE_CONTRACT_VERSION, MESSAGING_CONTRACT_VERSION, PUBLISHER_CONTRACT_VERSION, REVIEWER_CONTRACT_VERSION, TRACKER_CONTRACT_VERSION } from "./contracts/versions.ts";
import { FAKE_TRACKER_WRITING } from "./fakes/tickets/tracker-writing.ts";
import { NO_TOOLING } from "./manifest.ts";
import type { Tooling } from "./manifest.types.ts";
import type { CatalogPlugin } from "./manifest.types.ts";

/** The version of each concern's contract in this release: what a plugin written now declares. */
export const CONTRACT_VERSIONS: Readonly<Record<Concern, string>> = {
  tracker: TRACKER_CONTRACT_VERSION, codeHost: CODE_HOST_CONTRACT_VERSION, publisher: PUBLISHER_CONTRACT_VERSION,
  reviewer: REVIEWER_CONTRACT_VERSION, exposure: EXPOSURE_CONTRACT_VERSION, messaging: MESSAGING_CONTRACT_VERSION,
};

/**
 * The tooling a fake declares: the fake tracker's writer tools, so a core test of the writer builds on the fake, and none for the rest.
 * @param concern the concern the fake stands for
 */
const fakeTooling = (concern: Concern): Tooling => (concern === "tracker" ? Object.freeze({ ...NO_TOOLING, connectorServers: ["fake"], writer: FAKE_TRACKER_WRITING }) : NO_TOOLING);

/** The fakes, one per concern: in-memory implementations (`src/plugins/fakes/`) that pass their concern's suite and that core's own tests use. They run no host, so a host file cannot enable one. */
export const FAKES: readonly CatalogPlugin[] = Object.freeze(CONCERNS.map((concern): CatalogPlugin => Object.freeze({
  name: `fake-${concern}`, concern, description: `An in-memory ${concern} that passes the ${concern} contract suite, for core's tests.`,
  contract: CONTRACT_VERSIONS[concern], entry: null, settings: Object.freeze({}), tooling: fakeTooling(concern), where: "fake", dir: null,
})));
