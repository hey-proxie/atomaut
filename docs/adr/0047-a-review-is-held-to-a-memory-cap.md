# A review is held to a memory cap that its leases raise

HEY-143 took the memory cap off every run's scope, because `budget run` puts each heavy command in a scope of its own and caps that. A reviewer's sandbox cannot start a scope, so a review's commands were held to nothing, and on 30 December 2026 one review took 19.1 GB and the host ran out of memory. The board now holds a review's scope to 6 GB and no swap, plus the allowed memory of each lease held in it.

## Considered options

- **Let the sandbox start scopes.** Each command would get its own cap, but the sandbox would then reach the user manager, which can run any command outside it.
- **One fixed cap.** It is simpler, but one that fits a leased typed lint lets a review hold that much with no lease at all.
- **Cap every run's scope.** Other runs have scopes for their commands, and a cap on the whole run would stop the agent's own work, which HEY-143 removed.

## Consequences

- A command that outgrows the cap is stopped inside the review's scope, and the review carries on.
- Commands in one review share its cap, so one without a lease can use what another leased. The host is still safe.
- Node takes a smaller default heap under any cap, so the reviewer's shell sets the heap itself.
