/** The checks of the writes to a pull request: draft, branch update, close and comment. */

import type { Subject } from "../../rows-support.types.ts";
import { expect, isObject, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import { withFeature } from "../probe-guards.ts";
import { rejects } from "./refusals.ts";

export const PULL_WRITE_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "setDraft makes a pull request a draft and ready again, and throws for one it cannot read": withFeature("setDraft", "the code host has no setDraft, which is optional (contract 5.17)", async ({ host, probe }) => {
    expect(await host.setDraft(probe.pull, true) === true, "setDraft(url, true) must answer true once the pull request is a draft");
    expect(await host.setDraft(probe.pull, true) === true, "making a draft of a draft must be done, not a refusal");
    expect(await host.setDraft(probe.pull, false) === true, "setDraft(url, false) must answer true once the pull request is ready");
    expect(await rejects(() => host.setDraft(probe.missing, true)), "setDraft must reject for a pull request it cannot read, never answer as if it were a draft");
  }),
  "updateBranch refuses an address that is no pull request, and never throws": withFeature("updateBranch", "the code host has no updateBranch, which is optional (contract 1.15)", async ({ host }) => {
    const answer = await host.updateBranch("not a pull request", "0".repeat(40));
    expect(isObject(answer) && answer.kind === "refused" && isString(answer.reason) && answer.reason !== "", "updateBranch must answer { kind: \"refused\", reason } for what is no pull request of the host, not reject or say it updated");
  }),
  "closePull throws for an address that is no pull request, so no caller reads a refusal as a close": withFeature("closePull", "the code host has no closePull, which is optional (contract 1.22)", async ({ host }) => {
    expect(await rejects(() => host.closePull("not a pull request", "closed by the conformance suite")), "closePull must reject for what is no pull request of the host, not answer as if it had closed it");
  }),
  "commentOnPull throws for an address that is no pull request, so no caller reads a refusal as a post": withFeature("commentOnPull", "the code host has no commentOnPull, which is optional (contract 1.26)", async ({ host }) => {
    expect(await rejects(() => host.commentOnPull("not a pull request", "posted by the conformance suite")), "commentOnPull must reject for what is no pull request of the host, not answer as if it had posted");
  }),
  "setPullNotice throws for an address that is no pull request, so no caller reads a refusal as written": withFeature("setPullNotice", "the code host has no setPullNotice, which is optional (contract 5.21)", async ({ host }) => {
    expect(await rejects(() => host.setPullNotice("not a pull request", { marker: "<!-- suite -->", body: "<!-- suite -->" })), "setPullNotice must reject for what is no pull request of the host, not answer as if it had written it");
  }),
};
