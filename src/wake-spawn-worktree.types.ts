/** The command and environment context a fake command runs in: its folder, and its environment. */
export type ExecContext = { cwd: string; env: Record<string, string> };

/** One command the fake host was asked to run: the command, its arguments, and its context. */
export type FakeCall = { command: string; args: string[] } & ExecContext;

/** What a fake code host is set up to answer: its claim, its repositories, and its folders. */
export type FakeHostOptions = { claimExit?: number; claimOutput?: string; existing?: string[]; declineExit?: number; gitFails?: string; branchOf?: Record<string, boolean>; dirty?: boolean; makeRowDir?: boolean; rowDirectory?: string };

/** What a spawn records about the roles it registers and the keys it records. */
export type SpawnExtras = { registered?: string[]; recorded?: string[] };

/** The refusal a spawnable role is answered with. */
export type RefusalReply = { refusal: string };
