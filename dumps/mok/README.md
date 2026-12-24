# Synthetic MOK dumps

Each size is a pair written by one run: `dump.sql` builds the SQLite dump the MOK app and the
importer read, and `expected.json` is the state Core should end in after importing it.

| Size | Period | Seed | Rows | Checked in the MOK app |
|---|---|---|---:|---|
| S | 2024-07-01 … 2024-12-31 | 20240701 | 413 | yes, 2026-10-14: every live balance to the cent |

`references/mok-bot-report-S.xlsx` is the old bot's balance report on S, which `./compare --test-dump S`
reads. **It is wrong where S is right**, so that comparison fails; `expected.json` is the reference:

- The bot ignores a category deleted with `moneyBack: 1`, which deletes the operations under it and gives
  their money back. S's category 3 takes 6,067.70 USD and 8,683 RSD with it; on the EUR accounts a later
  balance edit hides the gap.
- Its history replays operations as first entered, at their first date and deleted ones included, where
  Core holds the final state: Cash on 2024-07-04 is 90.50 to the bot, 137.50 in Core.
- It merges an account into the deleted one whose uid it reuses.

**S is a temporary copy** of `fintrace-mok-importer`'s
`src/test/resources/synthetic/mok-synthetic-S-dump.*` (commit `d302064`), written by the importer's
Kotlin generator. It is replaced when `fintrace-dumpgen` writes the dumps here (`design-decisions.md`
§7.9); M and L arrive with it.
