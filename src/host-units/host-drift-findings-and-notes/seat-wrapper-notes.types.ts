import type { HostConfig } from "../shipped-unit-texts-and-declarations.ts";

/** The options of `seatWrapperNotes`: the host, the seat folder, and the resolver of `claude`, for tests. */
export type SeatWrapperNotesOptions = { host?: HostConfig; seatDir?: string; resolve?: () => string | null; };
