/** A piece of a test run while one extra report is in the shared list; the list is restored after it. */
export type ReportScene = () => void;

/** One run of `main` over stand-ins: its exit code, each write it sent and each error line it printed. */
export interface MainRun { code: number; sent: string[][]; error: string[] }
