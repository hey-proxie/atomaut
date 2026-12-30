import type { ChildProcess } from "node:child_process";

import type { Lease } from "../index.types.ts";

/** One run of the host test: its lease, the scope it runs in, that scope's cgroup directory, and its process. */
export type LearntRun = Readonly<{ lease: Lease; unit: string; directory: string; child: ChildProcess }>;
