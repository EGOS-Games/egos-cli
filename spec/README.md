# The EGOS API spec

`openapi.json` is a snapshot of the EGOS public API's OpenAPI 3.1 document, the file the API serves at
`https://studio.egos.games/api/v1/openapi.json`. The SDK's types and the CLI's commands are generated from it:

```sh
pnpm generate          # regenerate packages/sdk/src/generated and packages/cli/src/generated
pnpm check:generated   # what CI runs: fails if the generated files are out of date
```

To update the snapshot from the live API, run `pnpm spec:fetch` (or add `-- --url <url>`), then `pnpm generate`,
and commit the spec and the generated files together. The fetch sends `EGOS_TOKEN=egos_pat_…` when it is set.

Snapshot: API version 1.0.0, 51 operations: games, scenes, puzzles, hints, variables, flows (get, check, trace),
usages, media, panels, tests, test runs, analytics, snapshots, changes (propose, approve, apply, undo), devices,
sessions, bookings, revenue, search, fetch, docs search, reference (blocks, component types) and me.
