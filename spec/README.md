# The EGOS API spec

`openapi.json` is a snapshot of the EGOS public API's OpenAPI 3.1 document, the file the API serves at
`https://studio.egos.games/api/v1/openapi.json`. The SDK's types and the CLI's commands are generated from it:

```sh
pnpm generate          # regenerate packages/sdk/src/generated and packages/cli/src/generated
pnpm check:generated   # what CI runs: fails if the generated files are out of date
```

To update the snapshot from the live API, run `EGOS_TOKEN=egos_pat_… pnpm spec:fetch` (or add `-- --url <url>`),
then `pnpm generate`, and commit the spec and the generated files together. While the API is in limited access
the spec is served only with a token: without `EGOS_TOKEN` the fetch gets a 404.

Snapshot: API version 1.0.0, read operations (games, flows, usages, devices, sessions, bookings, revenue, media, me).
