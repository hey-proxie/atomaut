import type { FakeAudit } from "./code-host-audit.types.ts";
import type { FakeClasses } from "../reports/code-host-classes.types.ts";
import type { FakeClosing } from "../pulls/code-host-closing.types.ts";
import type { FakePlumbing } from "../repository/code-host-plumbing.types.ts";
import type { FakePullwork } from "../pulls/code-host-pullwork.types.ts";
import type { FakeQueue } from "../pulls/code-host-queue.types.ts";
import type { FakeReadouts } from "../reports/code-host-readouts.types.ts";

/** What the last callers of `src/` read beyond the world's rows and pull requests, one group of fields per section. */
export type FakeTail = { pullwork: FakePullwork; audit: FakeAudit; closing: FakeClosing; classes: FakeClasses; queue: FakeQueue; readouts: FakeReadouts; plumbing: FakePlumbing };
