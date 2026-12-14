// @ts-check
/**
 * module: a Whisper that hears and a Kokoro that speaks only what a test tells them, for the voice plugin's tests (HEY-70)
 */

export type Heard = Readonly<{ url: string; redirect: RequestRedirect | undefined; speech?: { input: string; voice: string; response_format: string }; form?: FormData }>;

type Servers = Readonly<{ transcript?: () => string; bytesPerChar?: number }>;

/** The two servers. `options` say what Whisper hears (`transcript`) and how many bytes Kokoro answers for each character (`bytesPerChar`). */
export function fakeServers(options: Servers = {}) {
  const requests: Heard[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const speech = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    requests.push({ url, redirect: init.redirect, speech, form: init.body instanceof FormData ? init.body : undefined });
    return answerTo(url, speech, options);
  }) as typeof fetch;
  return { fetch: fetchImpl, requests, spoken: () => requests.flatMap(({ speech }) => (speech === undefined ? [] : [speech.input])) };
}

function answerTo(url: string, speech: Heard["speech"], { transcript = () => "", bytesPerChar = 1 }: Servers): Response {
  if (url.endsWith("/audio/transcriptions")) return new Response(JSON.stringify({ text: transcript() }));
  return new Response(speech === undefined ? "{}" : new Uint8Array(speech.input.length * bytesPerChar).fill(65));
}
