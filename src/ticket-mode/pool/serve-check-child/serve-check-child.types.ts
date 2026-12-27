import type { ServeCheck } from "../../../install/service.ts";
import type { Run } from "../../../install/service/index.types.ts";

/** What the serve check's child answered: its checks, or why there are none. `isCut` is true when a signal ended the child or one of its calls. */
export type ServeCheckAnswer = Readonly<{ checks: readonly ServeCheck[]; isCut: boolean }> | Readonly<{ failure: string; isCut: boolean }>;

/** A runner that notes whether a signal ended any call made through it. */
export type NotedRun = Readonly<{ run: Run; wasCut: () => boolean }>;

/** The child's last line as read, before its fields are checked. */
export type PrintedAnswer = Readonly<{ checks?: unknown; isCut?: unknown }>;
