---
"atomaut": minor
---

The monitoring stack now alerts in Grafana: a unit or board line that keeps failing, a new failure that repeats, one far above its usual rate, and a unit that should have succeeded and did not. The dashboard shows the units failing now, and leaves out lines that are no failure. Run the install again on the store and on each shipper to get them (HEY-289).

A stopped instance or ui is no longer recorded by systemd as a failed unit.
