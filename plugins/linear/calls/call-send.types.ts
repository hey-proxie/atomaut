/** A call's address and request, and who is told when an attempt of it may have reached Linear and got no answer. */
export type Sent = Readonly<{ url: string; init: RequestInit; unanswered?: () => void }>;
