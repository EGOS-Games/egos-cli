# @egos/sdk

A typed client for the [EGOS](https://egos.games) public API, generated from its OpenAPI spec.

```sh
npm install @egos/sdk
```

```ts
import { createEgosClient, unwrap, paginate, EgosApiError } from '@egos/sdk';

const egos = createEgosClient({ token: process.env.EGOS_TOKEN! });

const me = await unwrap(egos.GET('/me'));
console.log(`${me.user.name} in ${me.org.name} (${me.role})`);

for await (const game of paginate((cursor) => unwrap(egos.GET('/games', { params: { query: { cursor, limit: 100 } } })))) {
    console.log(game.id, game.name);
}

try {
    await unwrap(egos.GET('/games/{gameId}', { params: { path: { gameId: 'missing' } } }));
} catch (error) {
    if (error instanceof EgosApiError && error.code === 'not_found') console.log('No such game');
    else throw error;
}
```

## What it does on top of the generated client

- **Auth.** `token` is a personal access token (`egos_pat_…`) or an OAuth access token (`egos_at_…`), or a function returning one. The function is asked on every request, so it can refresh a token.
- **Retries.** A `429`, a `503`, or a `500` whose code is `unavailable` (how the EGOS cloud answers it) is waited out and tried again, up to `maxRetries` (default 3). The wait comes from `Retry-After`, the problem's `retryAfterSec`, or `RateLimit-Reset`, else exponential backoff. A wait longer than `maxRetryDelayMs` (default 60 s) isn't waited: the error is returned with `retryAfterSec`.
- **Idempotency.** Every write gets an `Idempotency-Key`, the same one on each retry, unless you set your own.
- **Errors.** `unwrap` returns the data or throws an `EgosApiError` with the problem's stable `code`, `status`, `scope` (for `insufficient_scope`), `issues` (for `invalid_input`), `retryAfterSec` and the server's `requestId`.
- **Pagination.** `paginate` and `collect` follow `nextCursor` across pages.
- **Deprecation.** A `Deprecation` or `Sunset` header is reported once per operation (`onDeprecation`, a console warning by default).

The underlying client is [openapi-fetch](https://openapi-ts.dev/openapi-fetch/), so paths, parameters and answers are typed from the spec. Node 20 or later.

MIT licensed.
