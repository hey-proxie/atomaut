// @ts-check

/**
 * What a first review is told about the verdict door's refusal at an equal patch (A11-482), and where its verdict file goes. A stacked pull request rebased onto main after the one below it merged has a new head and the same patch:
 * the door refuses a second APPROVE there (exit 3), and the board reads the standing approval from GitHub, records it for the head and asks the arm bot. The file goes at the top of the checkout because that is the one place the board
 * reads a verdict file from (`verdictFileIn`), and the refused copy the door keeps beside it (A11-290) with it.
 */
export const EQUAL_PATCH_RULE = "Write your verdict file at the top of your checkout, never in `/tmp`: the board reads it only there. "
  + "If the verdict door refuses with exit 3 because an APPROVED review stands at an equal patch (its message says \"approved at equal patch\"), the verdict is already the pull request's: "
  + "post nothing, write no second verdict, and end your turn with the line `approved at equal patch`. The board records that approval for this head and asks the arm bot.";

/** What the reviewer is asked to say of a send-back (HEY-375), so the board can count the two kinds. It changes nothing about what is approved or refused. */
export const SEND_BACK_RULE = "A verdict that asks for changes carries one line of its own, after its first line: `Send-back: paperwork` when every finding is answered by editing the pull request's body or its `.acceptance/` file alone, else `Send-back: code`. "
  + "Below that line it carries one more, `Reason: <word>`, the word of the first finding that blocks: `untested` (a change that no test fails on), `acceptance` (an exception against the acceptance), `contract` (the contract is not met), `paperwork` (the body or the `.acceptance/` file alone) or `other`. "
  + "An approval carries no such lines. They change nothing about what you approve or refuse.";
