#!/usr/bin/env node
// Downloads the speech models into public/models and copies the ONNX Runtime
// WASM files into public/ort, so cymface runs speech fully offline: nothing
// is fetched from Hugging Face or a CDN at runtime.
//
//   npm run models            CPU/WASM set (~200 MB): works in any browser
//   npm run models -- --gpu   also the WebGPU set (~+530 MB): faster on Apple silicon
//
// Re-running skips files that are already complete.

import { mkdir, stat, copyFile, readdir, rename } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { KOKORO_MODEL as KOKORO, WHISPER_MODEL as WHISPER, SPEAKER_MODEL as SPEAKER, KOKORO_VOICES } from '../src/lib/voices.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'public')
const gpu = process.argv.includes('--gpu')
const HF = 'https://huggingface.co'

const VOICES = KOKORO_VOICES.map((v) => v.id)

const files = [
  [KOKORO, ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx']],
  [WHISPER, [
    'config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json',
    'added_tokens.json', 'special_tokens_map.json', 'vocab.json', 'merges.txt', 'normalizer.json',
    'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx',
  ]],
  [SPEAKER, ['config.json', 'preprocessor_config.json', 'onnx/model.onnx']], // 27 MB, who is talking
]
if (gpu) {
  files[0][1].push('onnx/model.onnx') // fp32 for WebGPU
  files[1][1].push('onnx/encoder_model.onnx', 'onnx/decoder_model_merged_q4.onnx')
}

async function download(url, dest) {
  try {
    if ((await stat(dest)).size > 0) return 'cached'
  } catch {
    // not there yet
  }
  await mkdir(dirname(dest), { recursive: true })
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  const tmp = `${dest}.part`
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp))
  await rename(tmp, dest) // only complete files get the real name
  return `${((await stat(dest)).size / 1e6).toFixed(1)} MB`
}

const jobs = []
for (const [repo, list] of files) {
  for (const f of list) jobs.push([`${HF}/${repo}/resolve/main/${f}`, join(out, 'models', repo, f), `${repo}/${f}`])
}
for (const v of VOICES) {
  jobs.push([`${HF}/${KOKORO}/resolve/main/voices/${v}.bin`, join(out, 'models', 'kokoro-voices', `${v}.bin`), `voices/${v}.bin`])
}

console.log(`cymface: fetching speech models${gpu ? ' (with WebGPU set)' : ''} into public/models`)
for (const [url, dest, label] of jobs) {
  process.stdout.write(`  ${label} … `)
  console.log(await download(url, dest))
}

// ONNX Runtime WASM, normally loaded from jsDelivr by transformers.js.
const require = createRequire(import.meta.url)
let ortDist = dirname(require.resolve('onnxruntime-web'))
while (!ortDist.endsWith('dist') && ortDist !== dirname(ortDist)) ortDist = dirname(ortDist)
await mkdir(join(out, 'ort'), { recursive: true })
for (const f of await readdir(ortDist)) {
  if (/^ort-wasm.*\.(wasm|mjs)$/.test(f)) await copyFile(join(ortDist, f), join(out, 'ort', f))
}
console.log('  ONNX Runtime WASM … copied to public/ort')
console.log('Done. Speech runs offline from here.')
