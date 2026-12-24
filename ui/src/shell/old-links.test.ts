import { oldLinkTarget } from "./old-links.ts";

describe("oldLinkTarget", () => {
  it.each([
    ["no query and no anchor", { search: "", hash: "" }, "/tickets"],
    ["a run's anchor", { search: "", hash: "#run-A11-1" }, "/runs/A11-1"],
    ["a run's anchor, and the instance its link names", { search: "?connection=personal", hash: "#run-A11-129" }, "/runs/A11-129?connection=personal"],
    ["a run key that needs encoding, as the old board's card id carried it", { search: "?connection=work", hash: "#run-A11%202" }, "/runs/A11%202?connection=work"],
    ["a writer request's anchor, which has no address of its own", { search: "?connection=work", hash: "#writer-w1" }, "/tickets?connection=work"],
    ["the Settings anchor", { search: "", hash: "#/settings" }, "/settings/models"],
    ["the Settings anchor, and the instance its link names", { search: "?connection=personal", hash: "#/settings" }, "/settings/models?connection=personal"],
    ["the instance alone", { search: "?connection=personal", hash: "" }, "/tickets?connection=personal"],
    ["any other query, kept whole", { search: "?connection=a&x=1", hash: "" }, "/tickets?connection=a&x=1"],
    ["an anchor the old board had no card for, kept for a place on Tickets", { search: "?connection=personal", hash: "#A11-9" }, "/tickets?connection=personal#A11-9"],
    ["an anchor that is not a valid encoding", { search: "", hash: "#run-%E0%A4%A" }, "/tickets#run-%E0%A4%A"],
    ["a bare run anchor with no key", { search: "", hash: "#run-" }, "/tickets#run-"],
  ])("sends %s", (_name, { search, hash }, target) => {
    expect(oldLinkTarget(search, hash)).toBe(target);
  });
});
