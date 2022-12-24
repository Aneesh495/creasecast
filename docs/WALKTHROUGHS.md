# Walkthroughs

## Rain-cut chase

Run `make dls-demo`. The executable reconstructs the ICC example 4 chase from the published checkpoints. The interim delivery sequence fills in unreported balls and is labelled reconstructed. Inspect the allocation cuts at 12.0 and 22.0 overs. The targets are 218 and 209. At rain abandonment after 30.2 overs, the stopped par is 159 and Team 1 wins by five runs. [Example and table](https://images.icc-cricket.com/image/upload/prd/orlbya4cqyhqaceje3b2.pdf)

## Archived Test

Run `make replay` or open a Test under Archive. The adapter unfolds the source delivery stream and puts the official recorded outcome after the final source delivery. The Test forecast shows a draw probability in the middle of a match and certainty on the observed final draw in the demonstration. The archive has no session-clock observations. [Cricsheet JSON](https://cricsheet.org/format/json/)

## Mobile scoring and correction

Start a new T20I with manual scoring. Record four off the bat and then two wides. Preview shows six runs and one legal ball. Open the delivery at the timeline thumb and correct the wide to one with a reason. The timeline and exported JSON retain the revision. Importing the JSON into a fresh browser runs the same validation as scoring.

## Missing revised target

Start an ODI chase in manual mode, record a cut, and inspect the pending status. The new allocation is recorded. Scoring waits for an attributed revised target. Choose the target to win and enter the figure plus its source. A qualifying abandoned chase instead asks for a stopped-game par. [ICC playing conditions](https://www.icc-cricket.com/about/cricket/rules-and-regulations/playing-conditions)

## Checking a failed evidence claim

Run `make verify EVIDENCE=<path> TRAIN_SOURCE=<research-commit>` from the exact runtime checkout. The verifier compares source files and checks raw forecasts against the held-out population. The diagnostic stores intentionally manipulated copies and the verifier's rejection reasons under its negative-control directory.

## Browse the pinned archive

Run `make archive` and start `make serve`. Under Archive, enter `1505123` and open the match. At the last event the replay shows West Indies winning the Super Over. Searching for `63963` opens a Test from before model calibration, so its in-progress forecast is unavailable. Toggle the category and format filters to browse women's matches. Source licensing and the meaning of the result fields are documented by Cricsheet. [Format](https://cricsheet.org/format/json/) · [Licensing](https://cricsheet.org/licensing/)

## Record a lineup after scoring has started

Open Innings and clock and choose Confirm playing XI. Select the team, enter eleven names and record the team-sheet source. The scorer rejects a roster that contradicts an already named player. Inspect sources before and after that event to check what was known. If a confirmed player is replaced, use Record replacement.
