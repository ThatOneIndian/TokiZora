import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const wasmBytes = readFileSync(resolve(__dirname, '../../wasm/tokizora_wasm_bg.wasm'));
