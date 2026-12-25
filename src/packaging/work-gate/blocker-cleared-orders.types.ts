import type { heldRow } from "./gate-builders-fixture.ts";

/** A claimed row as the fixture builds it, which the clearing checks compare in pairs. */
export type HeldRow = ReturnType<typeof heldRow>;
