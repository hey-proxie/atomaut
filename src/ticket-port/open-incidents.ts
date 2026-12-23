import { delegate } from "../plugins/rows.ts";
export type { OpenIncidentRead } from "../plugins/contracts/code-host-rows.ts";

export const openIncidentsOf = delegate("openIncidentsOf");
