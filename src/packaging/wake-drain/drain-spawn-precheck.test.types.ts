/** The options of the claim's precheck: where its warning lines go. */
export type ClaimabilityOptions = { warn?: (line: string) => void };

/** The claim's precheck for one order: the refusal it gives, or `null` when the row may spawn. */
export type ClaimCheck = (order: { causeKey: string }) => string | null;

/** One batch entry the `node` list read is handed: the `gh` arguments of one repository's pull request list. */
export type ListCall = { args: string[] };
