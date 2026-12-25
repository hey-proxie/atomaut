import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { GuideSection } from "./cut-over-guide.types.ts";

const GUIDE = readFileSync(fileURLToPath(new URL("../../docs/guide/voice-cut-over.md", import.meta.url)), "utf8");
const README = readFileSync(fileURLToPath(new URL("../../README.md", import.meta.url)), "utf8");
const VOICE_README = readFileSync(fileURLToPath(new URL("./README.md", import.meta.url)), "utf8");
const MESSAGING = readFileSync(fileURLToPath(new URL("../../docs/messaging.md", import.meta.url)), "utf8");

/** The `## Step N: title` sections of `text`, in order, each with its body up to the next `## ` heading. */
function stepsOf(text: string): GuideSection[] {
  return text.split(/^(?=## )/m).filter((section) => section.startsWith("## Step ")).map((section) => {
    const [heading, ...rest] = section.split("\n");
    return { title: heading.replace(/^## /, ""), body: rest.join("\n") };
  });
}

function assertLabelledParagraphs({ title, body }: GuideSection): void {
  for (const label of ["Check", "Go back"]) {
    const paragraph = new RegExp(String.raw`^\*\*${label}:\*\* (\S.*)$`, "m").exec(body);
    assert.ok(paragraph !== null && paragraph[1].length > 20, `${title}: no "**${label}:**" paragraph that says something`);
  }
}

const STEPS = stepsOf(GUIDE);
/** The order the ticket gives: alongside and disabled, a week in parallel, speech on, the Shortcuts last. */
const ORDER = [/alongside/i, /week/i, /speech/i, /Shortcuts/];

describe("HEY-73: the cut-over guide", () => {
  test("it has four steps, numbered from 1, in the ticket's order", () => {
    assert.equal(STEPS.length, ORDER.length, STEPS.map((step) => step.title).join(" | "));
    for (const [index, step] of STEPS.entries()) {
      assert.match(step.title, new RegExp(`^Step ${index + 1}: `), step.title);
      assert.match(step.title, ORDER[index], step.title);
    }
  });

  test("each step has a Check paragraph and a Go back paragraph, each with words in it", () => {
    for (const step of STEPS) assertLabelledParagraphs(step);
  });

  test("the week's step runs the plugin with `speak` set to false, and the speech step takes it off", () => {
    const [, week, speech] = STEPS;
    assert.match(week.body, /--set speak=false/);
    assert.match(week.body, /`speak` as the boolean `false`/);
    assert.match(speech.body, /Remove `speak`/);
  });

  test("the Shortcuts go last, after speech is on, and `claude-voice` is kept as an interrupt wrapper with a backup", () => {
    const last = STEPS[3];
    assert.match(last.body, /exec atomaut interrupt:session liaison/);
    assert.match(last.body, /claude-voice\.bak/);
    assert.match(last.body, /Keep "Claude stop"/);
  });

  test("the README and the voice README link it, and the messaging doc names the spoken persona", () => {
    assert.match(README, /\(docs\/guide\/voice-cut-over\.md\)/);
    assert.match(VOICE_README, /\(\.\.\/\.\.\/docs\/guide\/voice-cut-over\.md\)/);
    assert.match(MESSAGING, /SPOKEN_PERSONA/);
    assert.match(MESSAGING, /\(guide\/voice-cut-over\.md\)/);
  });

  test("HEY-104: it has a section for a ticket-only host: where messaging is set, how the seat starts, how to check it and go back", () => {
    const section = /^## On a ticket-only host\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(GUIDE)?.[1] ?? "";
    assert.notEqual(section, "", "the guide has no `## On a ticket-only host` section");
    assert.match(section, /`tickets\.messaging`/);
    assert.match(section, /"liveDelivery": \["liaison"\]/);
    assert.match(section, /atomaut plugin install voice/);
    assert.match(section, /the board does/);
    assert.match(section, /tickets\.herdrSession/);
    assert.match(section, /herdr --session <tickets\.herdrSession> agent list/);
    assert.match(section, /`liaison: started` line/);
    assert.match(section, /atomaut interrupt:session liaison/);
    assert.match(section, /atomaut plugin disable voice/);
    assert.equal(STEPS.length, 4, "the new section is not a fifth step");
    assert.match(MESSAGING, /guide\/voice-cut-over\.md#on-a-ticket-only-host/);
  });
});
