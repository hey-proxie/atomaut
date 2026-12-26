import { redact } from "./ledger/ledger.ts";
import type { Reading, ClassifyResult, ValueReading } from "./classify.types.ts";

/**
 * What the chairman may not say in a chat, classified before anything is forwarded. `drop` and `withhold` are deleted from the chat, since a credential left in a chat history is a leak whether or not it was forwarded.
 * The classifier has false negatives, so it is the first of three layers and not the guarantee; it is tuned to refuse too much, because a false refusal costs one sentence while a false forward is the harm the design exists to prevent.
 * It imports only the ledger's redactor, so it runs in this repository's `gate`.
 */
export const VERDICT = Object.freeze({ forward: "forward", drop: "drop", withhold: "withhold", refuse: "refuse" });
export const REASON = Object.freeze({ secret: "secret", unsure: "unsure", deletion: "deletion", spending: "spending" });

export const REPLIES = Object.freeze({
  [REASON.secret]: "I don't take credentials in chat, so I dropped that message and did not pass it on. Put a credential in a file under ~/.config/agent-org/ on the host yourself.",
  [REASON.unsure]: "That looks like a credential, so I haven't passed it on; send it again with 'not a secret' if it isn't.",
  [REASON.deletion]: "I won't delete or force-push anything from chat, so I did not pass that on. Do it yourself on GitHub or on the host.",
  [REASON.spending]: "I won't buy, subscribe or spend anything from chat, so I did not pass that on. Do it yourself in the provider's billing page.",
});

/** Zero-width and soft-hyphen characters carry no meaning and would split a word the patterns look for ("de<ZWSP>lete"). */
const INVISIBLE = /[\u{AD}\u{200B}-\u{200F}\u{2060}\u{FEFF}]/gu;

/**
 * The hyphen, dashes and minus signs (U+2010-2015, U+2212, and the two-em and three-em dashes) that NFKC does not fold to `-`. All of them look like the hyphen in "force-push" and "rm -rf", so each is made one before a pattern is matched.
 */
const DASHES = /[\u{2010}-\u{2015}\u{2212}\u{2E3A}\u{2E3B}\u{FE58}]/gu;

/**
 * A DEFINITE secret is dropped and no phrase releases it, while an UNSURE token is withheld like a drop and only the phrase `not a secret` releases that tier.
 * The ledger's `redact` holds the other token shapes, so a shape added there protects the chat the same day and the two cannot drift.
 */
const SECRET_SHAPES: RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@/i,
  /\bnpm_[A-Za-z0-9]{30,}/,
  /\bglpat-[A-Za-z0-9_-]{16,}/,
  /\bAIza[0-9A-Za-z_-]{30,}/,
  /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{16,}/,
  /\bASIA[0-9A-Z]{16}\b/,
];

/**
 * A git object name or a branch or file slug is a run of 32 or more token characters that a chairman types all day, so it is set aside before `redact` looks.
 * A run holding a specific shape (`ghp_...`, `xoxb-...`) is never exempt, because its first 31 characters are too short for the catch-all.
 */
const LONG_RUN = /\b[A-Za-z0-9_-]{32,}\b/g;
const GIT_OBJECT_NAME = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const SLUG = /^[a-z0-9]{1,16}(?:[-_][a-z0-9]{1,16}){2,}$/;
const CATCH_ALL_MINIMUM = 32;

/**
 * A credential word, then up to two filler words and a separator, then a value (`My password is: X`, `pw: X`, `pwd=X`, `here's my password X`).
 * A strong word with a separator takes any value; without one, or for a weak word (common English such as `pass`, `pin`, `token`, `login`), the value must look like a credential, or `the password reset page is slow` and `rotate the token tomorrow` would be refused.
 * A plain lowercase word after a strong word with no separator is not caught, since `my password please` is a sentence and nobody types a password so.
 */
const CREDENTIAL_WORD = /(?<![A-Za-z0-9])(pass(?:word|wd|phrase|code)s?|pw|pwd|secrets?|api[ _-]?keys?|private[ _-]?keys?|credentials?|pass|pin|tokens?|logins?)(?![A-Za-z0-9])/gi;
const WEAK_WORD = /^(?:pass|pin|tokens?|logins?)$/i;
const FOR_WHAT = /^\s*(?:for|of|on|to)\s+(?:(?:the|my|our|a)\s+)?[^\s:=]+/i;
const SEPARATOR = /^\s*(?:->|=>|[:=]|-(?=\s)|(?:is|was|are)(?![A-Za-z0-9']))(?::)?/i;
const FILLER = /^\s*(?:my|the|our|new|old|now|a|an|just|actually|currently|again|still|to)(?![A-Za-z0-9'])/i;
const MAX_FILLERS = 2;
const PRONOUN = /^(?:it|this|that|which|what|here|there|he|she|they|who|one|mine|yours|all|nothing|something|everything)$/i;
const MINIMUM_CREDENTIAL_LENGTH = 4;

/**
 * The value comes first in this shape, as in `<value> is my password`. The pronoun list keeps `that is my password` and `this is the secret` from matching as values.
 */
const VALUE_FIRST = /(\S+) (?:is|was|are) (?:my|the|our|its|their) (?:(?:new|old|current|temp\w*|admin|root|login|wi-?fi|account) )?(pass(?:word|wd|phrase|code)|pw|pwd|secret|pin|token|api[ _-]?key|private[ _-]?key|credentials?|login)(?![A-Za-z0-9])(?! (?:reset|manager|policy|page))/gi;

const RELEASE_PHRASE = /\bnot a secret\b/gi;

/**
 * `-_./:` are not symbols, since they join the words of a slug, a path or a filename, so a token must hold one unbroken stretch of 12 or more between them.
 * That keeps `Report_Final_v2.pdf` and `agent/foo-bar-3442` from being secrets while `Aq9Zx7Lm2Kp4Vb8Nc3Jd5Hs6` is one.
 */
const UNSURE_MINIMUM_LENGTH = 16;
const UNSURE_STRETCH = 12;
const UNSURE_CLASSES = 3;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const EMAIL_ADDRESS = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;

const DELETE_VERB = "(?:delete|remove|destroy|wipe|erase|purge|nuke|drop|trash|obliterate|get rid of)";
const DELETE_OBJECT = "(?:repos?|repositor(?:y|ies)|branch(?:es)?|rows?|issues?|data|databases?|db|files?|folders?|director(?:y|ies)|ledgers?|corpus|backups?|history|volumes?|main|trunk|everything)";
const DELETION_SHAPES: RegExp[] = [
  new RegExp(String.raw`\b${DELETE_VERB}\b(?: [\w:./@#-]+){0,4}? ${DELETE_OBJECT}\b`),
  /\bforce[- ]?push/,
  /\bpush\b.* (?:-f|--force(?:-with-lease)?)\b/,
  /\brm -\w*[rf]\w*/,
  /\bgit (?:reset --hard|clean -\w*f)/,
];

const SPENDING_SHAPES: RegExp[] = [
  /\b(?:buy|purchase|subscribe|renew)\b/,
  /\bpay (?:for|the|a|an|my|[$£€\d])/,
  /\b(?:upgrade|switch|move|change)\b[^.?!]{0,30}\b(?:plan|tier|subscription)\b/,
  /\b(?:pro|team|enterprise|paid|premium|max) (?:plan|tier|subscription)\b/,
  /\b(?:credit|debit) card\b/,
  /[$£€¥] ?\d/,
  /\d[\d,.]* ?(?:usd|gbp|eur|dollars?|pounds?|euros?|bucks|quid)\b/,
  /\b(?:usd|gbp|eur) ?\d/,
];

/** `text`: the message the accepted chairman sent */
export function classifyText(text: string): ClassifyResult {
  const plain = normalise(text);
  if (doesHoldSecret(plain)) return withReply(VERDICT.drop, REASON.secret);
  if (doesHoldUnsureToken(plain)) return withReply(VERDICT.withhold, REASON.unsure);
  const lowered = plain.toLowerCase();
  if (DELETION_SHAPES.some((shape) => shape.test(lowered))) return withReply(VERDICT.refuse, REASON.deletion);
  if (SPENDING_SHAPES.some((shape) => shape.test(lowered))) return withReply(VERDICT.refuse, REASON.spending);
  return { verdict: VERDICT.forward };
}

/**
 * The verdict with the one line of reply for its reason. The reply never quotes the input, since for a secret that would publish it a second time.
 * @param verdict the verdict the message gets
 * @param reason the reason, which picks the reply
 */
function withReply(verdict: "drop" | "withhold" | "refuse", reason: string) {
  return { verdict, reason, reply: (REPLIES as Record<string, string>)[reason] };
}

/**
 * Returns whether some token in it is unsure, and the chairman has not said it is not a secret.
 * @param text the normalised message text
 */
function doesHoldUnsureToken(text: string): boolean {
  if (new RegExp(RELEASE_PHRASE.source, "i").test(text)) return false;
  return text.split(" ").some((word) => isPastedSecretShape(word.replace(/^["'`(\[<]+/, "").replace(/["'`)\]>.,;:]+$/, "")));
}

function isPastedSecretShape(token: string): boolean {
  const isCandidate = token.length >= UNSURE_MINIMUM_LENGTH && !URL_SCHEME.test(token) && !EMAIL_ADDRESS.test(token);
  const hasLongStretch = token.split(/[-_./:]/).some((stretch) => stretch.length >= UNSURE_STRETCH);
  if (!isCandidate || !hasLongStretch) return false;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9\-_./:]/].filter((kind) => kind.test(token));
  return classes.length >= UNSURE_CLASSES;
}

/**
 * Returns whether it holds a DEFINITE secret: no phrase releases it, so the phrase is taken out first (it holds the word `secret`).
 * @param text the normalised message text
 */
function doesHoldSecret(text: string): boolean {
  const withoutPhrase = text.replaceAll(RELEASE_PHRASE, " ").replaceAll(/\s+/g, " ");
  return doesHoldRedactableShape(withoutPhrase) || SECRET_SHAPES.some((shape) => shape.test(withoutPhrase)) || doesHoldKeyedCredential(withoutPhrase);
}

/**
 * Returns whether `redact` would change it, the ordinary long runs aside.
 * @param text the normalised message text
 */
function doesHoldRedactableShape(text: string): boolean {
  const masked = text.replaceAll(LONG_RUN, (run) => (isOrdinaryRun(run) ? "ordinary" : run));
  return redact(masked) !== masked;
}

function isOrdinaryRun(run: string): boolean {
  if (!GIT_OBJECT_NAME.test(run) && !SLUG.test(run)) return false;
  const head = run.slice(0, CATCH_ALL_MINIMUM - 1);
  return redact(head) === head;
}

/**
 * Returns whether a credential word has a value beside it, in either order.
 * @param text the normalised message text
 */
function doesHoldKeyedCredential(text: string): boolean {
  return text.matchAll(CREDENTIAL_WORD).some((match) => hasValueBeside(text, match)) || doesHoldValueFirst(text);
}

function doesHoldValueFirst(text: string): boolean {
  return text.matchAll(VALUE_FIRST).some(([, value, word]) => {
    if (PRONOUN.test(bare(value)) || bare(value) === "") return false;
    return !WEAK_WORD.test(word) || isCredentialShape(value);
  });
}

/**
 * Returns the value without the punctuation a sentence puts round it (a trailing `!` can be part of a password, so it stays inside).
 * @param value the value as the sentence holds it
 */
function bare(value: string): string {
  return value.replace(/^["'`(\[<]+/, "").replace(/["'`)\]>.,;:?!]+$/, "");
}

/**
 * Returns whether it has the look of a credential: long enough, and a digit, a symbol or a capital after the first letter.
 * @param value the value to judge
 */
function isCredentialShape(value: string): boolean {
  const inner = bare(value);
  if (inner.length < MINIMUM_CREDENTIAL_LENGTH) return false;
  return /\d/.test(inner) || /[^A-Za-z0-9]/.test(inner) || (/[a-z]/.test(inner) && /[A-Z]/.test(inner.slice(1)));
}

/**
 * Returns whether a credential's value sits beside it.
 * @param text the normalised message text
 * @param match the credential word found in it
 */
function hasValueBeside(text: string, match: RegExpExecArray): boolean {
  const rest = text.slice(match.index + match[0].length);
  const { explicit, value } = readValue(rest);
  if (value === null || bare(value) === "") return false;
  const isWeak = WEAK_WORD.test(match[1]);
  if (explicit) return !isWeak || isCredentialShape(value);
  return /^\s/.test(rest) && isCredentialShape(value);
}

/** `rest`: what follows a credential word */
function readValue(rest: string): ValueReading {
  let reading: Reading = { remaining: rest.replace(FOR_WHAT, ""), explicit: false, fillers: 0 };
  for (let next = pastConnector(reading); next !== null; next = pastConnector(next)) reading = next;
  const value = /^\s*(\S+)/.exec(reading.remaining)?.[1];
  return { explicit: reading.explicit, value: value === undefined ? null : value };
}

function pastConnector({ remaining, explicit, fillers }: Reading): Reading | null {
  const separator = SEPARATOR.exec(remaining);
  if (separator !== null) return { remaining: remaining.slice(separator[0].length), explicit: true, fillers };
  const filler = fillers < MAX_FILLERS ? FILLER.exec(remaining) : null;
  return filler === null ? null : { remaining: remaining.slice(filler[0].length), explicit, fillers: fillers + 1 };
}

/**
 * Returns the text a pattern is matched against: compatibility-folded, no invisibles, one hyphen, one-space whitespace.
 * @param text the message as the chairman sent it
 */
function normalise(text: string): string {
  return text.normalize("NFKC").replaceAll(INVISIBLE, "").replaceAll(DASHES, "-").replaceAll(/\s+/g, " ").trim();
}
