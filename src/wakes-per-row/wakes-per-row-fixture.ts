/**
 * The date window the wakes-per-row tests read, shared by the test files that split them by subject.
 * @param iso an ISO instant
 */
export const at = (iso: string) => Date.parse(iso);
export const WINDOW = { from: at("2026-10-04T00:00:00Z"), to: at("2026-10-04T13:00:00Z") };
