import type { Handled } from "../inbound.types.ts";

/** The accepted value the inbound core mints for a forwarded update. */
export type Accepted = Extract<Handled, { action: "forward" }>["accepted"];
