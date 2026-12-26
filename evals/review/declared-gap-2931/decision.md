## Decisions (the planner, 2026-12-26)

* **Decision:** The plan narrows "Tests on the real pool: a queued round starts before new tickets queued earlier; a round with a large learnt need starts next when small new tickets are queued behind it.". It reads: "A queued round on an open pull request starts before every new ticket queued earlier, unless that ticket is urgent; a round with a large learnt need starts next when small new tickets are queued behind it." Why: the order is the board's to apply, and `urgent` is the way to pass a round
