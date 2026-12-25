/** A fixture pull request or row, with fields the tests set one by one. */
export type Fixture = Record<string, any>;

/** One call the recorder saw the fake code host take: what it was and the request it carried. */
export type RecordedCall = { kind: string; request: any };

/** The options of the recorder: whether the first read is refused. */
export type RecorderOptions = { refuse?: boolean };

/** Only the kind of a recorded call, which is all the kind lists need. */
export type RecordedKind = { kind: string };

/** A handler the fake host's recorded request is answered by, taking the request and answering it. */
export type RecordedHandler = (request: unknown) => unknown;
