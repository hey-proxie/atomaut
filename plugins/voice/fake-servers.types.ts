/** What a fake server heard: the request's URL and redirect policy, the speech it asked for, and the form it sent. */
export type Heard = Readonly<{ url: string; redirect: RequestRedirect | undefined; speech?: { input: string; voice: string; response_format: string }; form?: FormData }>;

/** What a fake server is told: what Whisper hears, and how many bytes Kokoro answers for each character. */
export type Servers = Readonly<{ transcript?: () => string; bytesPerChar?: number }>;
