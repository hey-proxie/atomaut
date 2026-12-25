/**
 * A made-up secret of each pattern in secret-patterns.json. Each is joined from parts here, so that no scanner of this repository reads one as real.
 * @module
 */
const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJ";

export const MADE_UP_SECRETS: Readonly<Record<string, string>> = {
  "linear-token": ["lin", "api", LETTERS].join("_"),
  "github-token": ["ghp", LETTERS].join("_"),
  "anthropic-or-openai-key": ["sk", "ant", "api03", LETTERS].join("-"),
  "slack-token": ["xoxb", "1234567890", LETTERS].join("-"),
  "slack-webhook": ["https://hooks.slack", ".com/services/T000/B000/", LETTERS].join(""),
  "aws-access-key": ["AKIA", "ABCDEFGHIJKLMNOP"].join(""),
  "telegram-token": ["123456789", LETTERS.slice(0, 35)].join(":"),
  "json-web-token": ["eyJ", LETTERS, ".", LETTERS, ".", LETTERS].join(""),
  "authorization-header": ["Authorization: ", "Bearer ", LETTERS].join(""),
  "private-key": ["-----BEGIN OPENSSH ", "PRIVATE KEY-----"].join(""),
  "gitlab-token": ["glpat", LETTERS].join("-"),
  "google-api-key": ["AIza", LETTERS.slice(0, 35)].join(""),
  "stripe-key": ["sk", "live", LETTERS].join("_"),
  "npm-token": ["npm", LETTERS.slice(0, 36)].join("_"),
  "password-in-url": ["postgres://user", ":hunter2@db.example/x"].join(""),
  "named-secret": ["api_key", '="', LETTERS, '"'].join(""),
  "secret-option": ["--to", "ken ", LETTERS].join(""),
  "cookie": ["Coo", "kie: session=", LETTERS].join(""),
  "key-body-line": LETTERS.repeat(2).slice(0, 70),
};

/** A line holding `secret`, made for the pattern `name`: a key's body is a line of its own, and every other shape sits inside one. */
export function lineWith(name: string, secret: string): string {
  return name === "key-body-line" ? secret : `a line with ${secret} in it`;
}

/** Further shapes of the same patterns, each a whole line. */
export const MORE_SECRET_LINES: readonly string[] = [
  ["redis://", ":Sup3rS3cretPass@localhost:6379"].join(""),
  ["aws_secret_access", "_key = ", LETTERS].join(""),
  ["SECRET", "_KEY=", LETTERS].join(""),
  [String.raw`{\"to`, String.raw`ken\":\"`, LETTERS, String.raw`\"}`].join(""),
  ["pass", "word=Ab!cd#ef$gh%ij"].join(""),
];

/** Lines of the ticket's kind that hold no secret and must get through. */
export const ORDINARY_LINES: readonly string[] = [
  "Entity not found: comment 0f3a9c12-7b1e-4c2a-9d3f-1a2b3c4d5e11 on HEY-11",
  "atomaut-chairman-listen.service: Failed with result 'exit-code'.",
  "tokenFile: /home/someone/.config/atomaut/linear-token is read at start",
  "see https://linear.app/example/issue/HEY-289 for the reason",
];
