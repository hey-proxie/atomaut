// @ts-check
/** The process a `start` asks for. */
export type StartRequest = Readonly<{ name: string; limit: string; limitMs: number; dir: string | null; ports: readonly number[]; health: string | null; env: readonly string[]; command: readonly string[] }>;
