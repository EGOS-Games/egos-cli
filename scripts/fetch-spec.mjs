// Downloads the EGOS API's OpenAPI document into spec/openapi.json.
// Usage: node scripts/fetch-spec.mjs [--url <url>]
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

const response = await fetch(url, { headers: { accept: 'application/json' } });
if (!response.ok) {
    console.error(`Could not fetch ${url}: HTTP ${response.status}`);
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
