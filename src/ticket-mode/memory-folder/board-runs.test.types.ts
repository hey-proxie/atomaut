import type { boardDependenciesOf } from "../server/instance.ts";

/** What the instance's board dependencies are made from, which a test stands in for. */
export type InstanceParts = Parameters<typeof boardDependenciesOf>;
