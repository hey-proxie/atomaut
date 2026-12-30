import assert from "node:assert/strict";
import { test } from "node:test";

import { endsInOperator, endsInsideQuote } from "./shell-continuation.ts";

test("#2178: the operator scanner itself", () => {
  const cases: Array<[string, boolean]> = [
    ["npm run build &&", true], ["npm run build &&  ", true], ["a ||", true], ["a |", true], ["a |&", true],
    ["a&&", true],
    ["a &", false], ["a && b", false], ["a | b", false], [String.raw`a \|`, false], ["a", false], ["", false],
  ];
  for (const [text, expected] of cases) {
    assert.equal(endsInOperator(text), expected, `endsInOperator(${JSON.stringify(text)})`);
  }
});

test("#2068: the quote scanner itself, on the shapes that decide the two halves apart", () => {
  const cases: [string, boolean][] = [
    ["node -e 'const a = 1;", true],
    ["node -e 'const a = 1;'", false],
    ["npm run lint # don't skip", false],
    ["node -e 'const s = \"a\";'", false],
    ["echo \"it's fine\"", false],
    ["echo \"unterminated", true],
    [String.raw`echo \' balanced-by-escape`, false],
    [String.raw`node -e "const s = \"a\";"`, false],
    ["curl http://example.test/page#anchor", false],
  ];
  for (const [text, expected] of cases) {
    assert.equal(endsInsideQuote(text), expected, `endsInsideQuote(${JSON.stringify(text)})`);
  }
});

test("#2088: a word starts after any bash METACHARACTER, not after whitespace alone -- `;# don't` is a "
  + "comment to bash, and reading it as an open quote swallowed the NEXT Acceptance command", () => {
  const cases: [string, boolean][] = [
    ["echo first;# don't", false],
    ["echo first |# don't", false],
    ["echo first &&# don't", false],
    ["echo first &# don't", false],
    ["(echo first)# don't", false],
    ["echo first\t# don't", false],
    ["(echo first;# don't", false],
    ["echo first >#don't", false],
    ["echo first <#don't", false],
  ];
  for (const [text, expected] of cases) {
    assert.equal(endsInsideQuote(text), expected, `endsInsideQuote(${JSON.stringify(text)})`);
  }
});

test("#2088 THE CONTROLS, which are not optional: a fix that returns `false` more often passes the rows "
  + "above and breaks the repo -- these are the shapes where `#` is NOT a comment, or where there is no "
  + "comment at all and the quote is genuinely open", () => {
  const cases: [string, boolean][] = [
    ["echo first # don't", false],
    ["# don't", false],
    ["curl http://example.test/page#anchor", false],
    ["node -e 'const a = 1;", true],
    ["echo first;# oops 'still open", false],
    ["echo 'a'# don't", true],
    ["echo \"a\"# don't", true],
    [String.raw`echo a\;# don't`, true],
  ];
  for (const [text, expected] of cases) {
    assert.equal(endsInsideQuote(text), expected, `endsInsideQuote(${JSON.stringify(text)})`);
  }
});
