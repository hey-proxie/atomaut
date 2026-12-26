/** What a configuration refusal throws back: the error it was refused with. */
export type ThrownError = { error: unknown };

/** The part of a project declaration that names the command run before a tick. */
export type BeforeTickDeclaration = { beforeTick: string };
