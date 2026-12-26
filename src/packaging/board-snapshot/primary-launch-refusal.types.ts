/** The two checkouts the policy scripts are launched from, and the environment they run in. */
export type PolicyCheckouts = { plain: string; linked: string; env: NodeJS.ProcessEnv };

/** One policy script's launch: the checkouts, the script's name, and the exit code its refusal gives. */
export type PolicyRun = PolicyCheckouts & { scripts: string; script: string; code: number };

/** A policy script run in one directory, with the environment it runs in. */
export type PolicyScriptRun = { scripts: string; script: string; cwd: string; env: NodeJS.ProcessEnv };
