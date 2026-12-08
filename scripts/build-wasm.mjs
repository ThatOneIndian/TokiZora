#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const crateDir = resolve(rootDir, 'crates/tokizora-wasm');
const pkgDir = resolve(crateDir, 'pkg');
const webSrcWasmDir = resolve(rootDir, 'apps/web/src/wasm');
const webPublicWasmDir = resolve(rootDir, 'apps/web/public/wasm');

const extraPaths = ['/Users/darshan/.cargo/bin', '/opt/homebrew/bin', '/usr/local/bin'];
const env = {
  ...process.env,
  PATH: `${extraPaths.join(':')}:${process.env.PATH ?? ''}`,
};

console.log('[tokizora] Building crates/tokizora-wasm with wasm-pack (--target web)...');
execFileSync('wasm-pack', ['build', crateDir, '--target', 'web', '--out-dir', pkgDir], {
  cwd: rootDir,
  env,
  stdio: 'inherit',
});

mkdirSync(webSrcWasmDir, { recursive: true });
mkdirSync(webPublicWasmDir, { recursive: true });

// Patch import.meta.url fallback so Metro classic <script defer> bundles never emit raw import.meta
const rawJs = readFileSync(resolve(pkgDir, 'tokizora_wasm.js'), 'utf8');
const metroSafeJs = rawJs.replace(
  /new URL\(['"]tokizora_wasm_bg\.wasm['"],\s*import\.meta\.url\)/g,
  "'/wasm/tokizora_wasm_bg.wasm'"
);
writeFileSync(resolve(webSrcWasmDir, 'tokizora_wasm.js'), metroSafeJs, 'utf8');

for (const dts of ['tokizora_wasm.d.ts', 'tokizora_wasm_bg.wasm.d.ts']) {
  const src = resolve(pkgDir, dts);
  if (existsSync(src)) {
    copyFileSync(src, resolve(webSrcWasmDir, dts));
  }
}

const wasmBin = resolve(pkgDir, 'tokizora_wasm_bg.wasm');
copyFileSync(wasmBin, resolve(webPublicWasmDir, 'tokizora_wasm_bg.wasm'));
copyFileSync(wasmBin, resolve(webSrcWasmDir, 'tokizora_wasm_bg.wasm'));

console.log('[tokizora] Synced WASM artifacts to apps/web/src/wasm and apps/web/public/wasm.');
