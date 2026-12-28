# Synthetic MOK dumps

Each size is a pair written by one run: `dump.sql` builds the SQLite dump the MOK app and the
importer read, and `expected.json` is the state Core should end in after importing it.

| Size | Period | Seed | Rows | Checked in the MOK app |
|---|---|---|---:|---|
| S | 2024-07-01 … 2024-12-31 | 20240701 | 413 | yes, 2026-10-14: every live balance to the cent |
| M | 2024-01-01 … 2024-12-31 | 20240101 | 1,519 | no |
| L | 2020-01-01 … 2024-12-31 | 20200101 | 13,744 | no |

M and L are written by [`fintrace-dumpgen`](../../dumpgen), and their seeds reproduce them:

```bash
cd dumpgen
go run ./cmd/fintrace-dumpgen mok --size M --seed 20240101 --force   # into dumps/mok/M
go run ./cmd/fintrace-dumpgen mok --size S --out /tmp/fresh-S        # a new S, its seed random
```

Three more sizes test the importer's 50 MiB upload limit. They are generated when needed and never committed:
XXXL's `dump.sql` alone is over GitHub's 100 MB.

| Size | `.mok` file, of the limit | Rows, about | Expected |
|---|---|---:|---|
| XL | 75% | 450,000 | accepted as an upload, too slow to import yet |
| XXL | 99% | 595,000 | accepted as an upload, too slow to import yet |
| XXXL | 150% | 900,000 | refused with 413 |

Each run also writes `<size>.mok`, the file the app and the import screen take; it is not committed.

`references/mok-bot-report-S.xlsx` is the old bot's balance report on S, which `./compare --test-dump S`
reads. **It is wrong where S is right**, so that comparison fails; `expected.json` is the reference:

- The bot ignores a category deleted with `moneyBack: 1`, which deletes the operations under it and gives
  their money back. S's category 3 takes 6,067.70 USD and 8,683 RSD with it; on the EUR accounts a later
  balance edit hides the gap.
- Its history replays operations as first entered, at their first date and deleted ones included, where
  Core holds the final state: Cash on 2024-07-04 is 90.50 to the bot, 137.50 in Core.
- It merges an account into the deleted one whose uid it reuses.

**S is kept, not regenerated**, because the bot's report was made from it. It comes from the importer's earlier
Kotlin generator, so its seed gives another dump in `fintrace-dumpgen`. The browser tests need its `S.mok`, which you
build once: `sqlite3 S.mok < dump.sql`.
