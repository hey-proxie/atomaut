import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";

import { appJwt } from "./jwt.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" },
});
const NOW = 1_800_000_000;

test("#4900: the app's JWT is RS256, issued by the app id, lives under ten minutes and verifies against its public key", () => {
  const jwt = appJwt({ appId: "123456", privateKey, now: NOW });
  const [header, claims, signature] = jwt.split(".", 3);
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url").toString()), { alg: "RS256", typ: "JWT" });
  const body = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert.equal(body.iss, "123456");
  assert.ok(body.exp - body.iat <= 600, `GitHub refuses a JWT living past ten minutes; this one lives ${body.exp - body.iat}s`);
  assert.ok(body.iat < NOW && body.exp > NOW, "iat is backdated for clock skew and exp is ahead");
  const verified = createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature, "base64url"));
  assert.equal(verified, true, "POSITIVE CONTROL: a signature that does not verify would make every other assertion about the JWT vacuous");
});
