import type { Unreadable } from "../../lib/unreadable.types.ts";
/** What a new-ticket run is granted in the test: whether it is a writer, its grants, and the tickets it created. */
export type GrantedRun = { writer: boolean; grants: string[]; created: string[] | Unreadable };
