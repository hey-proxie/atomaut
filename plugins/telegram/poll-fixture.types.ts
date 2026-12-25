/** One request the fake Telegram was sent: its method, JSON body and URL. */
export type Request = { method: string; body: Record<string, any>; url: string };

/** The answer the fake gives a call: a reply, a failure, or `"ok"` as an ordinary answer in the middle of a script. */
export type Reply = { status: number; body: Record<string, any> } | Error | "ok";

/** The settings of a fake Telegram: the updates it holds, the scripted first answers, and the call after which a run is stopped. */
export type FakeTelegramOptions = { updates?: any[]; script?: Reply[]; stopAfter?: number; };

