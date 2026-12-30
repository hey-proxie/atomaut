/**
 * What mints a token: the app, the file its private key is in (a path, never the key) and, when it has several, the installation to use.
 * `slug` is the app's URL name, which the minter never reads: it is what the wrapper answers `gh api user` with (`<slug>[bot]`, the login the app's
 * writes are authored as), because an installation token is refused `GET /user`. Absent, the wrapper answers nothing and the call goes through.
 */
export type AppIdentity = { appId: string, keyPath: string, installationId?: string, slug?: string };

/** The options of {@link appJwt}: the app's id, its private key and the time. */
export type JwtOptions = { appId: string, privateKey: string, now: number };

/** Reads the private key at a path. */
export type KeyReader = (path: string) => string;
