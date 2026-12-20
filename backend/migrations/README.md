# migrations

Embedded goose SQL migrations, numbered sequentially
(`00001_init.sql` …). Applied at boot when `MIGRATE_ON_START=true`.

Add new ones with `goose create <name> sql` (or hand-number following the
existing prefix sequence). Do not renumber existing files.
