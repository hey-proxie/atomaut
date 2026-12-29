/**
 * A made-up secret of each pattern in secret-patterns.json, and the one table of lines to hide and to keep that both users of the list run: the board's forms (`secret-text.test.ts`, `scan.test.ts`) and Vector's own
 * `vector test` (`vector.host.test.ts`). Each secret is joined from parts here, so that no scanner of this repository reads one as real.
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
  "bearer-token": ["Bearer ", LETTERS].join(""),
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
  "named-setting": ["MY_PA", "SS=made-up-value"].join(""),
  "assigned-secret": ["db_pw", "d=hunter2"].join(""),
  "named-setting-then-blank": ["AWS_SECRET_ACCESS", "_KEY made/UpValue0123456789"].join(""),
  "key-last-line": "bWFkZSB1cCBrZXk=",
};

/** The patterns that match a line of their own: a key's body. */
const WHOLE_LINE = new Set(["key-body-line", "key-last-line"]);

/** A line holding `secret`, made for the pattern `name`: a key's body is a line of its own, and every other shape sits inside one. */
export function lineWith(name: string, secret: string): string {
  return WHOLE_LINE.has(name) ? secret : `a line with ${secret} in it`;
}

/** Further shapes of the same patterns, each a whole line. */
export const MORE_SECRET_LINES: readonly string[] = [
  ["redis://", ":Sup3rS3cretPass@localhost:6379"].join(""),
  ["aws_secret_access", "_key = ", LETTERS].join(""),
  ["SECRET", "_KEY=", LETTERS].join(""),
  [String.raw`{\"to`, String.raw`ken\":\"`, LETTERS, String.raw`\"}`].join(""),
  ["pass", "word=Ab!cd#ef$gh%ij"].join(""),
];

/** A made-up value, and the start of it that no shown text may hold. */
export const MADE_UP_VALUE = ["Zx9", "madeUpValue", "0123456789"].join("");

/** The words that make a name a secret's. */
const SECRET_WORDS: readonly string[] = ["PASS", "PASSWD", "PASSWORD", "PWD", "SECRET", "TOKEN", "KEY"];

/** Lines to hide that name a secret: each word at the end of a name and inside one, with `=`, `:` and blanks before the value. Each holds {@link MADE_UP_VALUE}. */
export const NAMED_SECRET_LINES: readonly string[] = [
  ...SECRET_WORDS.flatMap((word) => [`MY_${word}`, `MY_${word}_FILE2`].flatMap((name) => ["=", ": ", " "].map((separator) => `${name}${separator}${MADE_UP_VALUE}`))),
  ...["DB_PWD", "db_pwd", "PASS", "KEY", "my-token", "passphrase"].map((name) => `export ${name}="${MADE_UP_VALUE}"`),
];

/** The first and last lines of a key block of each kind. */
const KEY_KINDS: readonly string[] = ["PGP PRIVATE KEY BLOCK", "OPENSSH PRIVATE KEY", "RSA PRIVATE KEY", "EC PRIVATE KEY", "PRIVATE KEY"];

/** The full lines of a made-up key's body, its padded last line, and PGP's checksum line. */
export const KEY_BODY: readonly string[] = [LETTERS.repeat(2).slice(0, 64), LETTERS.repeat(2).slice(3, 67), "bWFkZSB1cCBrZXk=", "=aB3d"];

/** A short last body line with no padding, which looks like any word: Vector may keep it where a block is one entry for each line. */
export const SHORT_BODY_LINE = ["c2hvcnQ", "tbGFzdA"].join("");

/** A made-up key block of each kind, as its lines. */
export const KEY_BLOCKS: readonly (readonly string[])[] = KEY_KINDS.map((kind) => [`-----BEGIN ${kind}-----`, ...KEY_BODY, `-----END ${kind}-----`]);

/** Lines of the ticket's kind that hold no secret and must get through. */
export const ORDINARY_LINES: readonly string[] = [
  "Entity not found: comment 0f3a9c12-7b1e-4c2a-9d3f-1a2b3c4d5e11 on HEY-11",
  "atomaut-chairman-listen.service: Failed with result 'exit-code'.",
  "tokenFile: /home/someone/.config/atomaut/linear-token is read at start",
  "see https://linear.app/example/issue/HEY-289 for the reason",
  "KEY A11-1120",
  "0f3a9c127b1e4c2a9d3f1a2b3c4d5e1100aa22bb",
  "HEAD is now at 0f3a9c127b1e4c2a9d3f1a2b3c4d5e1100aa22bb",
  "/home/someone/repos/example/src/monitoring/journal.ts",
  "password: ",
  "tokens: 1200",
  "PWD=/home/x",
  "MONKEY=bananas-and-more",
  "GITHUB_TOKEN is not set",
  "LINEAR_API_KEY required",
  "invalid token: expired",
  "PASS src/a.test.ts",
];
