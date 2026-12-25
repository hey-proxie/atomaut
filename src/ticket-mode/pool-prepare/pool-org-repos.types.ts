// @ts-check
import type { HostRepository } from "../../plugins/contracts/code-host.ts";

/** The organisation's repositories as the clone sweep last read them, and when it read them. */
export type SweptOrganisation = Readonly<{ at: number; repositories: readonly HostRepository[] }>;
