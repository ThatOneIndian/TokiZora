#!/usr/bin/env node
// After `expo export`: also serves the app at /app/ for tokizora.hoshizora.app, where / is the
// welcome page (see public/_redirects). dist/index.html stays the app for the desktop build and e2e.
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
await mkdir(`${dist}app`, { recursive: true });
await copyFile(`${dist}index.html`, `${dist}app/index.html`);
console.log('Copied the app to dist/app/index.html');
