import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/** The fake code host the labels test runs against, held in one place so each test can replace it. */
export type HostState = { host: ReturnType<typeof createFakeCodeHost> };
