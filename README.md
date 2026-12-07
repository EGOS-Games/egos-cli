# egos-cli

The EGOS SDK and CLI, built from the EGOS public API's OpenAPI spec.

| Package | What it is |
|---|---|
| [`@egos/sdk`](packages/sdk) | A typed TypeScript client for the EGOS API: generated types, retries on 429, pagination, `Idempotency-Key`. |
| [`@egos/cli`](packages/cli) | The `egos` command line, built on the SDK. |

Both need Node 20 or later. The API is at `https://studio.egos.games/api/v1`; every call acts for one member in one organization, with the token's scopes and no more than the member's role allows.

## Development

```sh
pnpm install
pnpm generate          # regenerate the SDK types and CLI commands from spec/openapi.json
pnpm typecheck
pnpm test              # unit tests against a mock API built from the spec
pnpm build
```

`spec/openapi.json` is a snapshot of the API's spec; see [spec/README.md](spec/README.md) to update it. CI checks that the generated files match it.

`spec:fetch` needs a token while the API is in limited access: `EGOS_TOKEN=egos_pat_… pnpm spec:fetch` (an unauthenticated fetch gets a 404).

Publishing to npm is wired in `.github/workflows/release.yml` but switched off. [RELEASING.md](RELEASING.md) lists what must be in place before it's turned on: the `npm` environment with required reviewers, and a granular npm token limited to the `@egos` packages.

## License

MIT. See [LICENSE](LICENSE).
