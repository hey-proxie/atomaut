import { expect, test } from "@rstest/core";

import { RECENT_MEMORY, recentOf, rememberOpened } from "./search-memory.ts";

test("a remembered ticket nobody holds is kept with `assignee: null`, which an older page reads, and comes back with none", () => {
  const ticket = { key: "A-1", title: "t", project: null, status: "Backlog", statusOrder: 1, priority: 0, labels: [] };
  rememberOpened(localStorage, { key: "A-1", title: "t", ticket, run: null });
  const [kept] = JSON.parse(localStorage.getItem(RECENT_MEMORY)!);
  expect(kept.ticket.assignee).toBeNull();
  expect(recentOf(localStorage).matches[0].ticket?.assignee).toBeUndefined();
});
