/** HEY-694: the `gh` calls that change the label saying why a pull request is held. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { LABEL_DESCRIPTION_MAX } from "./hold-label.ts";
import type { Refusal } from "./reason-label.test.types.ts";
import { isReasonLabelledAsync, REASON_DESCRIPTION } from "./reason-label.ts";

const REPO = "a11ign/control";
const URL = `https://github.com/${REPO}/pull/300`;
const LABELS = `repos/${REPO}/issues/300/labels`;

/** A `gh` that answers every call with the labels of a pull request no write changes. */
const deaf = async () => JSON.stringify([{ name: "worker stopped" }]);

/** A `gh` over a pull request carrying `labels`, which refuses with `refuse`'s text where it gives one. */
function labelling(labels: readonly string[] = ["hold:board"], refuse: Refusal = () => null) {
  const calls: string[][] = [];
  const on = new Set(labels);
  const gh = async (arguments_: string[]) => {
    calls.push(arguments_);
    const refused = refuse(arguments_);
    if (refused !== null) throw new Error(refused);
    if (arguments_.includes("POST")) on.add(arguments_.at(-1)?.replace("labels[]=", "") ?? "");
    if (arguments_.includes("DELETE")) on.delete(decodeURIComponent(arguments_.at(-1)?.split("/").at(-1) ?? ""));
    return JSON.stringify([...on].map((name) => ({ name })));
  };
  return { gh, calls, on };
}

test("HEY-694: takes the old reason off, makes the new label in the repository, puts it on and reads back, leaving hold:board alone", async () => {
  const { gh, calls, on } = labelling(["hold:board", "worker is fixing"]);
  assert.equal(await isReasonLabelledAsync(URL, { put: "waits for review", takeOff: ["worker is fixing"] }, gh), true);
  assert.deepEqual(calls, [
    ["api", "-X", "DELETE", `${LABELS}/worker%20is%20fixing`],
    ["label", "create", "waits for review", "--force", "--description", REASON_DESCRIPTION, "--color", "fbca04", "-R", REPO],
    ["api", "-X", "POST", LABELS, "-f", "labels[]=waits for review"],
    ["api", `${LABELS}?per_page=100`],
  ]);
  assert.deepEqual([...on], ["hold:board", "waits for review"]);
  assert.ok(REASON_DESCRIPTION.length <= LABEL_DESCRIPTION_MAX);
});

test("HEY-694: a take-off alone makes no label, and one that is not there is done", async () => {
  const { gh, calls } = labelling(["hold:board"], (arguments_) => (arguments_.includes("DELETE") ? "gh: Label does not exist (HTTP 404)" : null));
  assert.equal(await isReasonLabelledAsync(URL, { takeOff: ["worker stopped"] }, gh), true);
  assert.deepEqual(calls.map((arguments_) => arguments_[1]), ["-X", `${LABELS}?per_page=100`]);
});

test("HEY-694: a refusal throws in GitHub's first line, and labels that read back otherwise are false", async () => {
  const refused = labelling([], (arguments_) => (arguments_.includes("POST") ? "gh: Resource not accessible (HTTP 403)\nsecond line" : null));
  await assert.rejects(isReasonLabelledAsync(URL, { put: "waits for review" }, refused.gh), { message: "gh: Resource not accessible (HTTP 403)", cause: new Error("gh: Resource not accessible (HTTP 403)\nsecond line") });
  await assert.rejects(isReasonLabelledAsync("https://github.com/a11ign/control", { put: "waits for review" }, refused.gh), /control/);
  assert.equal(await isReasonLabelledAsync(URL, { put: "waits for review" }, deaf), false, "the new one is not on");
  assert.equal(await isReasonLabelledAsync(URL, { takeOff: ["worker stopped"] }, deaf), false, "the old one is still on");
});
