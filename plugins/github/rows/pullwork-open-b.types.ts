/** The answers of the fake `gh`: the login of `api user`, and the viewer of the GraphQL read, each a text or a function that gives it. */
export type FakeGhAnswers = { user: string | (() => string); viewer: string | (() => string) };
