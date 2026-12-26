/** The inputs of `isTokenRefreshNeeded`: the cache directory, the role, the clock in epoch seconds, and the margin a token must keep. */
export type TokenRefreshRequest = { cacheDir: string; role: string; now: number; marginSeconds?: number };
