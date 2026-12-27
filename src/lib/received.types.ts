/** Why a read failed, by the key of the answer that holds `null` for it. */
export type UnreadableReasons<T> = Readonly<Partial<Record<keyof T, string>>>;

/** An answer as `received.test.ts` receives one. */
export type Answer = { held?: string; version?: string; kept: string | null };
