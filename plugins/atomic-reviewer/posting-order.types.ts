/** What the posting order is written from: the pull request, the reviewer's session, the door's path and the checkout's. */
export type PostingFacts = Readonly<{ number: number; repository: string; head: string; session: string; door: string; checkout: string }>;
