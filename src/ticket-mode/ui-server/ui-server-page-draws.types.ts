/** The options of a page's service under test: whether it serves the draws route, which needs a draws file. */
export type DrawsOptions = Readonly<{ draws?: boolean }>;

/** The page's service over a state directory of its own: its key, a cookie of a paired browser, the draws file, every call it forwarded to an instance, and how it is posted to and closed. */
export type Service = Readonly<{ key: string; cookie: string; file: string; forwarded: string[]; post: (body: unknown, headers: Record<string, string>) => Promise<Response>; [Symbol.asyncDispose]: () => Promise<void> }>;

/** A check run against a page's service, which it may await. */
export type ServiceCheck = (service: Service) => Promise<void>;
