/** The kernel's out of memory kills: the lines of one, and how many errors each is by the scope it was in. */

import { BREAK_CHECK_SCOPES, OUT_OF_MEMORY, RUN_BREAK_CHECK_SCOPE } from "./journal-messages.test.support.ts";

/** The kernel's lines of one kill in the cgroup `scope`: the one that names it, then the kill, said twice as a whole cgroup's kill says it. */
export const memoryKillLines = (scope: string): string[] => [
  `oom-kill:constraint=CONSTRAINT_MEMCG,nodemask=(null),cpuset=user.slice,mems_allowed=0,oom_memcg=/user.slice/user-1000.slice/${scope},task_memcg=/user.slice/user-1000.slice/${scope},task=MainThread,pid=3929226,uid=1000`,
  OUT_OF_MEMORY,
  `Tasks in /user.slice/user-1000.slice/${scope} are going to be killed due to memory.oom.group set`,
  OUT_OF_MEMORY,
];

/** Kills, as the scope each was in and how many errors it is. */
export const MEMORY_KILLS: readonly (readonly [string, number])[] = [...[...BREAK_CHECK_SCOPES, RUN_BREAK_CHECK_SCOPE].map((scope) => [scope, 0] as const), ["b.service", 1], ["agent-org-run-t-HEY-439-worker-cmd-1798300000000.scope", 1]];
