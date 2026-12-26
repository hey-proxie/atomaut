import type { OldHost } from "./update-cut-short-fixture.ts";
import type { leftOn } from "./update-cut-short-in-process.test.support.ts";

/** A host whose run was cut after call `calls`, which was `after`, and what a whole run leaves. */
export type Finishing = { calls: number; host: OldHost; wanted: ReturnType<typeof leftOn>; after: string | undefined };
