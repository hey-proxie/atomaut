// @ts-check
// module: what the briefs say of a ticket's scope -- the outcome is the job, a problem on its path is fixed or named, and a live check must be able to fail; kept in one place so every brief quotes the same words
//
// THE OUTCOME BEATS THE OUT-OF-SCOPE LIST. A ticket's "out of scope" names separate work. A run once left the slow request it was asked to remove on the first click of the page, because the ticket called that code out of scope,
// and noted it as a decision made without a person: the cost moved and the outcome was not met. A ticket's author writes its scope before anyone has traced the work, so a run that finds the list in the way of the outcome
// follows the outcome.

/** What a worker, and a review round, do with the ticket's scope and with a problem they find on the path of their change. */
export const SCOPE_RULE = `## Leave the code better than you found it

The ticket's outcome is the job. Its out-of-scope list names separate work, and never excuses a problem on the path to that outcome. If something the ticket calls out of scope stops the outcome being met, the outcome wins: treat it as in scope, list that choice under "Decisions made without a person", and say so at the top of the pull request body. The out-of-scope list is not the ticket's Decisions, and this never reaches past the escalation list: a change that falls on it still stops for a person.

When you find a problem on the path of your change, in the code the ticket's user journey runs through or in the files you change:

- Fix it in this pull request when the fix is in the same package, with a test that fails without it.
- Otherwise, it is outside this ticket. Search the open tickets first, with your read-only tracker connector's search and the finding's own words. Then (with no search connector, say so in the pull request body, and the board searches for the title itself) write it to \`found-on-path.json\` in your ticket's folder, beside \`outcome.json\`: an array of at most 3 objects, \`{ "title": "<one line>", "description": "<markdown: what, where, evidence>", "existing": "<KEY>" | null, "escalation": "<id>" | null, "severity": "defect" | "silent-failure" | "follow-up" | "docs" }\`. Set \`existing\` to the key of an open ticket that already covers the defect, and \`escalation\` to the id of the escalation list's item when the defect is in one of its areas. Mark each finding with its \`severity\`, since the board files the most serious first: \`defect\` for something that does the wrong thing, \`silent-failure\` for something that fails or reports success without saying so, \`follow-up\` for work left to do, and \`docs\` for text only. When the finding only asks for a step that waits on a pull request, such as installing a release that holds it, add \`"step": { "after": "<pull request URL>", "needs": "merged" | "installed" }\`, and the board drops the finding once that is true. The board files the ticket for you through the tracker and relates it to yours, and queues nothing: you never call a tracker write tool, and you never file one by hand.
- Also name it under \`## Found on the path\` in the pull request body: what it is, where it is, what it leaves open, and the words "filed through found-on-path.json". A note under "Decisions made without a person" alone is not enough.

Never leave the code worse than you found it. A cost that moves to another step of the journey, such as from opening a page to its first click, has not been removed, and the outcome is not met.

For a ticket about speed or load, trace the journey before you change anything: the requests sent from opening the view through its first interaction, and the code that sends each one. The pull request body lists them, before and after.

Before you open or update a pull request, compare every limit, exception or "does not" its body states with each line of the ticket's Done-when and Acceptance. A known gap against a line is fixed. If it cannot be fixed, ask before the change goes up: a \`working\` outcome with a \`session\` wait and \`"escalation": "contradicts"\`, name in the ask the decision line you propose, to be recorded with \`add_decision\` in atomaut mcp, and carry on once the ticket's Decisions record the answer. In a round whose outcomes include no \`working\`, end \`needs-human\` with that escalation id instead. It is never only declared: not at the top of the body, not under "Decisions made without a person", and not because the plan decided it. What a \`Partial:\` line leaves for a later step is not a gap, nor is an After-merge line or one no branch can meet before merge. A behaviour you could not check live is not a gap either: say it is unchecked, as the live check rule says.`;

/** What a worker, and a review round, accept as a live check: one that would have failed on the base. */
export const LIVE_CHECK_RULE = "## A live check must be able to fail\n\nA live check counts only if it could have failed. Run it on the base first, or name what it would have shown there. When the data you have cannot show the behaviour, such as a dataset with none of the records the change is about, add or stub that data until it can, or say in the pull request body that the behaviour is unchecked live. For a change to what a view requests, record the requests through its first interaction, not only its first load.";

/** What a planner does with scope: the plan settles the journey, and its out-of-scope list never cuts the path to the outcome. */
export const PLANNER_SCOPE_RULE = "The plan's out-of-scope list names only separate work. It never names code the ticket's outcome depends on: if the ticket's own out-of-scope list does, the outcome wins, and the plan says so under `## Decisions made without a person`. "
  + "For a ticket about speed or load, the plan lists the requests the view sends from opening through its first interaction, and the code that sends each one, before it decides what to change. "
  + "A plan decision never narrows a line of the ticket's Done-when or Acceptance, unless the ticket's Decisions allow it: a plan that cannot meet a line stops with the `contradicts` item.";
