import type { FakeAudit } from "./code-host-audit.types.ts";
import type { FakeClasses } from "./code-host-classes.types.ts";
import type { FakeClosing } from "./code-host-closing.types.ts";
import type { FakePlumbing } from "./code-host-plumbing.types.ts";
import type { FakePullwork } from "./code-host-pullwork.types.ts";
import type { FakeQueue } from "./code-host-queue.types.ts";
import type { FakeReadouts } from "./code-host-readouts.types.ts";

/** What the last callers of `src/` read beyond the world's rows and pull requests, one group of fields per section. */
export type FakeTail = { pullwork: FakePullwork; audit: FakeAudit; closing: FakeClosing; classes: FakeClasses; queue: FakeQueue; readouts: FakeReadouts; plumbing: FakePlumbing };
