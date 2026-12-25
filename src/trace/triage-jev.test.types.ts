/** One row of the test sheet: its position, its session and cause, its ledger key, its cost, and what it was labelled. */
export type FixtureRow = { position: number; session: string; cause: string; causeKey: string; cost: string; label: string; excluded: boolean };

/** Jev's reply to one request: the label it chose and how sure it is, and whether the reply carried usage. */
export type Say = { choice: string; confidence: number; usage?: boolean };

/** One request's reply: Jev's answer, an HTTP status, or a connection that throws. */
export type Reply = Say | { status: number } | { throws: true };

/** The request one fake call received: its URL, its init and its parsed body. */
export type Call = { url: string; init: any; body: any };

/** Answers a request by its row's causeKey. */
export type AnswerFunction = (causeKey: string) => Reply;

/** The settings of one fake run: how long each reply takes, and how the key is read. */
export type RigOptions = { delayMs?: number; readKey?: (path: string) => string };

/** The settings of the fake fetch: how long each reply takes. */
export type FakeFetchOptions = { delayMs?: number };
