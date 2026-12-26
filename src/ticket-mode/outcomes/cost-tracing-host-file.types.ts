/** What one child process of the cost-tracing test left: its exit code, its output and whether it loaded row mode. */
export type ChildRun = { code: number | null; stdout: string; stderr: string; loadedRowMode: boolean };
