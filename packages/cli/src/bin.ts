#!/usr/bin/env node
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { osKeyring } from './credentials.js';
import { run } from './main.js';

async function readStdin(): Promise<string> {
    if (process.stdin.isTTY) {
        const rl = createInterface({ input: process.stdin, terminal: false });
        for await (const line of rl) {
            rl.close();
            return line;
        }
        return '';
    }
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString('utf8');
}

process.exitCode = await run(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    readStdin,
    stdinIsTTY: Boolean(process.stdin.isTTY),
    env: process.env,
    platform: process.platform,
    homedir: homedir(),
    keyring: osKeyring,
});
