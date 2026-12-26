/** The two rate-limit header values of a response: `used` is `null` when its header is absent, and `reset` is left out when its header is absent */
export type RateLimitHeaders = { used: string | null; reset?: string; };
