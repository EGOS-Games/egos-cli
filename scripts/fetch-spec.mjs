// Downloads the EGOS API's OpenAPI document into spec/openapi.json.
// Usage: EGOS_TOKEN=egos_pat_… node scripts/fetch-spec.mjs [--url <url>]
//
// While the API is in limited access the spec is served only with a token:
// without EGOS_TOKEN the API answers 404.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DEFAULT_URL = 'https://studio.egos.games/api/v1/openapi.json';

const args = process.argv.slice(2);
const urlFlag = args.indexOf('--url');
const url = urlFlag >= 0 ? args[urlFlag + 1] : DEFAULT_URL;
if (!url) {
    console.error('usage: node scripts/fetch-spec.mjs [--url <url>]');
    process.exit(2);
}

const headers = { accept: 'application/json' };
if (process.env.EGOS_TOKEN) headers.authorization = `Bearer ${process.env.EGOS_TOKEN}`;
const response = await fetch(url, { headers });
if (!response.ok) {
    const hint = response.status === 404 && !process.env.EGOS_TOKEN ? ' (the API is in limited access: set EGOS_TOKEN to a personal access token)' : '';
    console.error(`Could not fetch ${url}: HTTP ${response.status}${hint}`);
    process.exit(1);
}
const spec = await response.json();
if (typeof spec?.openapi !== 'string' || !spec.openapi.startsWith('3.')) {
    console.error(`${url} is not an OpenAPI 3 document`);
    process.exit(1);
}
const target = fileURLToPath(new URL('../spec/openapi.json', import.meta.url));
writeFileSync(target, `${JSON.stringify(spec, null, 2)}\n`);
console.log(`Wrote ${target} (API version ${spec.info?.version ?? 'unknown'})`);
