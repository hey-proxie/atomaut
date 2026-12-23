import { delegate } from "../plugins/rows.ts";
export type { OpenPullRead } from "../plugins/contracts/code-host-rows.ts";

export const openPullsOf = delegate("openPullBodiesOf");
