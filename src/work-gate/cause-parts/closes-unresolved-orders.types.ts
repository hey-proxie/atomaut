/** The order that tells `product-manager` that GitHub resolves no closing reference for the open pull requests that declare one. */
export type ClosesUnresolvedOrder = {
  session: string; cause: string; subject: string; discriminator: string;
  prompt: string; causeKey: string;
};

/** One issue that a pull request's `closingIssuesReferences` names, as GitHub returns it. */
export type ClosingIssueReference = { number: number; };
