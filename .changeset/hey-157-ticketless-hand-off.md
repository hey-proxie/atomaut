---
"agent-org": minor
---

A ticketless pull request with changes requested at its head, or approved and conflicting, now gets a ticket the board files and queues, instead of a needs-you card (HEY-157). After 20 minutes at an unchanged head, the board files one ticket for the pull request and head (title names the pull request, body quotes the review or the conflict, 45-minute budget), and queues it unplanned on the saved choice, within `tickets.filing.dailyCap`. The card is raised only when the board cannot file or queue the ticket, and its act then says why. A pull request held by its hand-off gets no `stalled` signal either.
