/** The part of the code host contract that changes a pull request's draft state (contract 5.17). */
export interface CodeHostDrafts {
  /**
   * Makes the pull request at `url` a draft (`isDraft`), or marks it ready for review, and answers whether it is now so. REJECTS, with the host's own first line, when it could not ask or was refused. A pull request already as asked is done.
   * A host without it cannot hold a pull request on purpose.
   */
  setDraft?(url: string, isDraft: boolean): Promise<boolean>;
}
