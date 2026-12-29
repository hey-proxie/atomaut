---
"atomaut": patch
---

The operator run no longer queues again a ticket that a person took off the board: a Remove is recorded (key, time, who) and holds until a person queues the ticket. It also leaves alone a ticket with an open blocker. The MCP `remove` tool takes an optional `who` (HEY-574).
