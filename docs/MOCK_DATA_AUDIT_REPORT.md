# Mock data audit

Changes in this checkout remove static gallery/event/achievement/project/stat arrays, remove hardcoded Home/About/News fallbacks, remove seeded demo CMS entries, remove the ten confirmed editorial placeholder JPEGs, and replace their CSS image references with gradients. `public/concept/SOURCES.md` now records that those photos were removed. A dry-run-first targeted cleanup utility exists at `server/scripts/cleanup-mock-content.js`.

The cleanup utility was **not run against a persistent database**. Production and local database record counts, genuine media count, genuine article count, and uncertain legacy records could not be inspected. No database truncation or production cleanup occurred. Synthetic fixtures used by the passing isolated tests were discarded with the ephemeral database. The actual production mock-data count is NOT TESTED.
