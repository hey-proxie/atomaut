/** The page's service over a state directory of its own: its key, a cookie of a paired browser, the reports file, and every call it forwarded to an instance. */
export type Service = Readonly<{ base: string; key: string; cookie: string; file: string; stateDir: string; forwarded: string[]; post: (body: unknown, headers: Record<string, string>) => Promise<Response>; [Symbol.asyncDispose]: () => Promise<void> }>;

/** A check run against a page's service. */
export type ServiceCheck = (service: Service) => Promise<void>;

/** The options of a service: whether it serves the reports route, which it does unless they say otherwise. */
export type ReportsOptions = Readonly<{ reports?: boolean }>;
