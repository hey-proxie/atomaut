import test from "node:test";
import assert from "node:assert/strict";
import { hasTierDecision } from "./untiered-ready-rows.ts";

/** A `ready` row with no decision and no excluding label: the shape the question is asked for. */
const BARE = Object.freeze({
  number: 466, title: "A mechanical row", body: "## What it is\n\nNothing about a tier.\n",
  labels: ["ready", "lane:any"].map((name) => ({ name })), comments: [{ body: "claimed" }],
});
const withLabel = (name: string, row: any = BARE) => ({ ...row, labels: [...row.labels, { name }] });
const withBody = (extra: string) => ({ ...BARE, body: `${BARE.body}\n${extra}\n` });
const withComment = (body: string) => ({ ...BARE, comments: [...BARE.comments, { body }] });

test("positive control: a ready row with neither the label nor the line has made no decision", () => {
  assert.equal(hasTierDecision(BARE), false);
});

test("negative control: the same row with `tier:haiku` has decided", () => {
  assert.equal(hasTierDecision(withLabel("tier:haiku")), true);
});

test("negative control: the same row with a `Tier: sonnet -- <reason>` line in its body, or in a comment, has decided", () => {
  const line = "Tier: sonnet -- touches the claim path, which Haiku is refused";
  assert.equal(hasTierDecision(withBody(line)), true, "in the body");
  assert.equal(hasTierDecision(withComment(line)), true, "in a comment");
  assert.equal(hasTierDecision(withComment(`${line}\r\nMore.\r\n`)), true, "in a comment GitHub stored with CRLF line ends");
  assert.equal(hasTierDecision(withComment("Looks fine.\n\n  tier: Sonnet -- needs a read of five files")), true, "indented, and in another case");
});

test("a `Tier: sonnet --` with an EMPTY reason is no decision, in the body and in a comment", () => {
  for (const empty of ["Tier: sonnet --", "Tier: sonnet --   ", "Tier: sonnet -- \r"]) {
    assert.equal(hasTierDecision(withBody(empty)), false, `${JSON.stringify(empty)} in the body is a decision nobody made`);
    assert.equal(hasTierDecision(withComment(empty)), false, `${JSON.stringify(empty)} in a comment is a decision nobody made`);
  }
});

test("a tier line that is not a line OPENING the form is not a decision: quoted in a fence, mid-sentence, or without the separator", () => {
  assert.equal(hasTierDecision(withBody("```\nTier: sonnet -- a reason\n```")), false, "inside a code fence");
  assert.equal(hasTierDecision(withBody("Say `Tier: sonnet -- reason` on the row.")), false, "inline, mid-line");
  assert.equal(hasTierDecision(withBody("Tier: sonnet because it is hard")), false, "no `--` separator");
  assert.equal(hasTierDecision(withBody("Tier: opus -- hard")), false, "another tier is not this decision");
  assert.equal(hasTierDecision(withBody("```\nx\n```\nTier: sonnet -- after the fence closed")), true, "a line AFTER a closed fence is a line");
});
