import { createSign } from "node:crypto";

import { AppTokenFailureError } from "./failure.ts";
import type { AppIdentity, JwtOptions, KeyReader } from "./jwt.types.ts";

/** GitHub refuses a JWT living past ten minutes; `iat` is set a minute back for the clock skew it also refuses. */
const JWT_LIFETIME_SECONDS = 540;
const JWT_BACKDATE_SECONDS = 60;

const base64url = (input: Buffer | string) => Buffer.from(input).toString("base64url");

/** The JWT of `app` signed with `privateKey` at `now`, or a failure at the `key` stage naming the key's path when it cannot sign. */
export function signJwt(app: AppIdentity, privateKey: string, now: number): string {
  try {
    return appJwt({ appId: app.appId, privateKey, now });
  } catch (error) {
    throw new AppTokenFailureError("key", `${app.keyPath} is not a private key that can sign`, { cause: error });
  }
}

/**
 * The app's RS256 JWT, which authenticates it (not an installation) for the two calls that trade it for a token.
 * @param options the app, its key and the time
 * @param options.appId the app's id
 * @param options.privateKey the app's private key
 * @param options.now the time, in epoch seconds
 */
export function appJwt({ appId, privateKey, now }: JwtOptions): string {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify({ iat: now - JWT_BACKDATE_SECONDS, exp: now + JWT_LIFETIME_SECONDS, iss: appId }));
  const signature = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(privateKey);
  return `${header}.${claims}.${base64url(signature)}`;
}

/** The key `readKey` reads at `keyPath`, or a failure at the `key` stage naming the path when it cannot be read. */
export function readPrivateKey(readKey: KeyReader, keyPath: string): string {
  try {
    return readKey(keyPath);
  } catch (error) {
    throw new AppTokenFailureError("key", `${keyPath} cannot be read`, { cause: error });
  }
}
