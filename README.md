# Automatic Filament Tracker

[Open the dashboard](https://neals404.github.io/automatic-filament-tracker/)

Try the demo without credentials. The live dashboard reads a separate private GitHub repository. Its owner can connect using a fine-grained token restricted to that repository with Contents read and write. Never commit tokens or print records here.

Enter the current grams per material and printer colour at each location. Match a previously used RGB code when available. Identical rolls share a balance. The laptop imports Bambu jobs while awake and signed in. The dashboard checks for changes every minute while open. The private repository also recalculates balances on new prints and stock changes.

Finished prints with a unique match deduct estimated grams. Failed, ambiguous or inconsistent jobs need review. Record actual usage manually before marking a review handled. Low stock appears first below 400 g. Reorder appears below 150 g.
