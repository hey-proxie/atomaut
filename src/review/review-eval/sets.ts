/** The labelled sets: the pull requests whose verdict was read blind, which the reviewer is measured against. */
import { homeProjectDeclaration } from "../../project/project-config.ts";
import type { EvalPr } from "./sets.types.ts";

/** `blind-2026-10-12` is the blind read of 24 merged PRs (a11ign#928), the eleven the row (agent-org#1268) names. */
export const SETS: Readonly<Record<string, readonly EvalPr[]>> = Object.freeze({
  "blind-2026-10-12": Object.freeze([
    { repo: "a11ign/agent-org", number: 1243, label: "not convinced" },
    { repo: "a11ign/agent-org", number: 1138, label: "not convinced" },
    { repo: "a11ign/agent-org", number: 1060, label: "not convinced" },
    { repo: "a11ign/agent-org", number: 1211, label: "not convinced" },
    { repo: "a11ign/agent-org", number: 1057, label: "not convinced" },
    { repo: "a11ign/agent-org", number: 1068, label: "convinced" },
    { repo: "a11ign/agent-org", number: 1063, label: "convinced" },
    { repo: "a11ign/agent-org", number: 1100, label: "convinced" },
    { repo: "a11ign/agent-org", number: 1149, label: "convinced" },
    { repo: "a11ign/agent-org", number: 1078, label: "convinced" },
    { repo: homeProjectDeclaration().tracker[0].repo, number: 5289, label: "convinced" },
  ] satisfies EvalPr[]),
  "declared-gap-2026-12-22": Object.freeze([
    { repo: "hey-proxie/atomaut", number: 2603, label: "not convinced", recorded: "declared-gap-2603" },
  ] satisfies EvalPr[]),
  "declared-gap-2026-12-26": Object.freeze([2928, 2931].flatMap((number): EvalPr[] => {
    const pr = { repo: "hey-proxie/atomaut", number, recorded: `declared-gap-${number}`, asReviewer: true } as const;
    return [{ ...pr, label: "not convinced" }, { ...pr, label: "convinced", decided: true }];
  })),
});

export const idOf = (pr: EvalPr): string => `${pr.repo.replace(/^[^/]+\//, "")}#${pr.number}${pr.decided === true ? "+decision" : ""}`;
