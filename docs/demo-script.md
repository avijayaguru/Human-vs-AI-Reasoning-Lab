# Three-minute demo script

Setup beforehand: run `npm run setup:local && npm run build && npm start`, and open
http://localhost:3000 in a fresh private window. The demo-mode banner is visible. Say so
out loud: the AI explanations in this demo are hand-written simulations.

| Time | Screen | What to do | What to say |
|---|---|---|---|
| 0:00–0:20 | Home | Point at “Think first. Compare second.” | “People and an AI often reach the same answer for different reasons — or different answers for reasons nobody wrote down. Reasoning Lab locks your first answer before you see anything, then compares what each explanation actually *stated*, with quotes.” |
| 0:20–0:40 | Challenges | Filter *Community planning*; point at the coming-soon categories | “Twelve original tasks. Math, chess and ethics are shown as coming soon, with no fake buttons, because each needs its own answer checker first.” |
| 0:40–1:15 | Venue task | Start; tick the required consent and leave research off. Choose **Harbor Community Center**. Type: *“Westfield is over budget, Oak Street too small. Two guests use wheelchairs, so Riverside (steps) and Summit (no lift) are out.”* | “Consent for processing and consent for research use are separate. My draft saves on this device only. Optional boxes left blank count as ‘not reported’, not as mistakes.” |
| 1:15–1:30 | Confirm dialog | Submit and lock | “One database transaction saves this response permanently, binds the frozen AI baseline, and queues exactly one evaluation. Double-clicking can’t create two.” |
| 1:30–2:15 | Results | Answer check, then “What you noticed”, then the requirement table, then click a “Not stated” / “Stated” cell to jump to the highlighted quote | “Both answers are checked by the same rules. My answer meets the step-free requirement; the (simulated) AI picked the cheapest venue, which breaks it, and its explanation never mentions access. Every highlight is an exact quote checked by the server. ‘Not stated’ means no sentence was found — not that the AI ‘didn’t think’.” |
| 2:15–2:35 | Findings + revision | Open *All findings*, press **Dispute** on one, then add a revision | “Automated findings are labelled provisional, and anyone can dispute one. A revision is stored separately; the first response never changes.” |
| 2:35–2:50 | Insights | Show the empty state | “No numbers until real, consented, first-attempt data exists and a reviewer approves the release. Small groups are hidden. Nothing is invented for the demo.” |
| 2:50–3:00 | My activity | Point at Withdraw and Delete | “Participants can withdraw or delete everything at any time. Next: an independent review of the tasks, then a small adult pilot.” |

Backup if something fails: run `npm test`. The seed tests show every answer key verified
by enumeration, and the database tests show the duplicate-submit and other-user checks.
