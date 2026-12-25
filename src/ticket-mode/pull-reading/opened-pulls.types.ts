import type { OpenedPull } from "../brief-text/brief-ticket-text.types.ts";
import type { poolFixture } from "../pool/pool-fixture.ts";
import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/** A pull request the lookup is about, before the board reads the open ones: its state and body as the host listed them, or as the board recorded them (`body` is unknown then). */
export type Candidate = Readonly<{ url: string; repo: string; state: OpenedPull["state"]; body: string | null }>;

/** The pool fixture a test builds. */
export type Fixture = ReturnType<typeof poolFixture>;

/** The fake code host a test drives. */
export type Host = ReturnType<typeof createFakeCodeHost>;

/** A fake code host with the first repository the board reviews. */
export type HostWithRepository = { host: Host; repo: string };
