# Failures are counted by a monitoring stack outside the board

Most failures the board missed were in units and log lines, not in the board's own code: units that restart for ever, and a retry that cannot succeed. We count them with ready-made, self-hosted tools (Vector, VictoriaLogs, VictoriaMetrics, Grafana) that read both hosts' journals, and the board only READS the alerts that are firing and lists each as one item of `needs_attention`. We chose this over an error table, rules and a page of our own, which would see only what our code reports and would be ours to maintain.

## Considered options

- **An error record in the board's database:** blind to units outside the board, and it stops counting when the board is down.
- **Self-hosted Sentry:** asks for 16 GB of memory.
- **Grafana calling a webhook on the board:** needs a write route and a secret on the board, and a call lost while the board restarts leaves an item wrong. Reading the firing alerts at each refresh opens, keeps and closes an item with no state of its own.

## Consequences

atomaut must work the same with none of this installed: with no `tickets.monitoring` setting the board reads nothing from the stack and sends nothing. It reads its own host's journal only when asked for the errors (`atomaut errors`, HEY-321), and keeps nothing.
