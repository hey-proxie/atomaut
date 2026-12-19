---
"agent-org": minor
---

The board lists a fleet box that is off the network for more than 24 h, or ready but off the fleet's build for more than 2 h, as a Needs you item (HEY-209). A new `fleet-boxes` source of the board's signals reads the control plane's `boxAlerts` record hourly through `tickets.fleetCommand status --json`, lists one `needs-you` item for each box (naming the box, how long, and the action: power/network or converge), and closes it at the first read after the box recovers. A failed read keeps the last list, and 24 h of failed reads add one item about the read itself.
