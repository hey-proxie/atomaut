/** The two rate-limit header values of a response: each is `null` when the header is absent */
export type RateLimitHeaders = { used: string | null; reset: string | null; };
