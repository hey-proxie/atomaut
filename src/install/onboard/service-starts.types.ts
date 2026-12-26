import type { ServiceName, Started } from "../service.ts";

/** What became of one service onboard started: whether it runs the way it should, the line that says so, and where it is served when it is. */
export type ServiceOutcome = Readonly<{ name: ServiceName; ok: boolean; line: string; address: string | null }>;

/** Starts one service and says where it runs. */
export type ServiceStarter = (name: ServiceName) => Promise<Started>;

/** One service to start, and how to start it. */
export type ServiceStart = { name: ServiceName; start: ServiceStarter };

/** Which optional services onboard sets up: the web terminal, and the auto-update service. */
export type ServicesSetUp = { terminal: boolean; autoUpdate: boolean };
