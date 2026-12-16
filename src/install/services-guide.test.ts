// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads two markdown pages and two constants of `service.ts`; nothing here runs `gh`, `herdr`, `launchctl` or `systemctl`
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SERVICE_NAMES, TOOL_SERVICES } from "./service.ts";

/** A page at `path`. Each one is spelled out below: `check:changed` selects a test that names a changed file's path (scripts/rstest/select-tests.ts). */
const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const guide = read("docs/guide/services.md");
const voiceReadme = read("plugins/voice/README.md");

/** The services `command`'s row names in brackets: `[herdr\|instance]` is `herdr` and `instance`. */
const listedIn = (command: string): string[] => /\[([a-z\\|-]+)\]/.exec(row(command))?.[1]?.split("\\|") ?? [];

/** The table row of `agent-org <command>`, where `command` is its first word. */
function row(command: string): string {
  const found = guide.split("\n").find((line) => new RegExp(`^\\| \`agent-org ${command}[ \`]`).test(line));
  assert.ok(found !== undefined, `the services guide has no \`agent-org ${command}\` row`);
  return found;
}

/** The words of `list`, a phrase that lists services, as `the instance, the ui and the listener`. */
const wordsOf = (list: string | undefined): string[] => list?.match(/[a-z-]+/g) ?? [];

for (const command of ["start", "stop", "status"]) {
  test(`the services guide's \`${command}\` row lists every service`, () => {
    const listed = listedIn(command);
    const missing = SERVICE_NAMES.filter((name) => !listed.includes(name));
    assert.deepEqual(missing, [], `the \`agent-org ${command}\` row does not list: ${missing.join(", ")}`);
  });
}

const restarted = [
  { where: "the `update` row", sentence: () => /and restarts (.+?) if they were running/.exec(row("update"))?.[1] },
  { where: "the \"Kept up to date\" paragraph", sentence: () => /A new release is built into .+? pointed at it; (.+?) restart onto it/.exec(guide.replaceAll("\n", " "))?.[1] },
];

for (const { where, sentence } of restarted) {
  test(`${where} of the services guide names every service an update restarts`, () => {
    const named = wordsOf(sentence());
    const missing = TOOL_SERVICES.filter((name) => !named.includes(name));
    assert.deepEqual(missing, [], `${where} does not say an update restarts: ${missing.join(", ")}`);
  });
}

const facts: Readonly<Record<string, readonly RegExp[]>> = {
  start: [/`agent-org messaging:listen`/, /`voice` messaging provider/, /`io\.github\.agent-org\.listener`/, /macOS only/, /`start`, `stop` and `status listener` each refuse/, /`agent-org onboard` never starts it/],
  stop: [/`agent-org stop listener`/, /not return at login until `agent-org start listener`/, /`voice` provider[^.]*microphone closes/],
};

for (const [command, patterns] of Object.entries(facts)) {
  test(`the \`${command}\` row says what a person needs to know about the listener`, () => {
    const text = row(command);
    const unsaid = patterns.filter((pattern) => !pattern.test(text)).map(String);
    assert.deepEqual(unsaid, [], `the \`agent-org ${command}\` row does not say: ${unsaid.join(", ")}`);
  });
}

test("the `start` row links to the voice README's section on the service", () => {
  assert.match(row("start"), /\]\(\.\.\/\.\.\/plugins\/voice\/README\.md#running-it-on-macos-as-a-service\)/);
  assert.match(voiceReadme, /^## Running it on macOS as a service$/m);
});
