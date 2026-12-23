# HEY-325, step 3 of 3: a round for an approved pull request goes ahead of new tickets of its priority

A queued review round whose open pull requests the pool last read approved starts before every new ticket of its own priority that can start, and `board_status` says it is a round for an approved pull request.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/decision-rounds/approved-rounds.test.ts src/ticket-mode/start-order/order.test.ts
```
