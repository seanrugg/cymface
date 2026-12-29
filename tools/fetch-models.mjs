#!/usr/bin/env node
// Downloads the speech models into public/models and copies the ONNX Runtime
// WASM files into public/ort, so cymface runs speech fully offline: nothing
// is fetched from Hugging Face or a CDN at runtime.
//
//   npm run models       CPU/WASM set (~200 MB): works in any browser
//   npm run models:gpu   also the WebGPU set (~+530 MB): faster with a supported GPU
//
// Every file is pinned in models.lock.json to one commit and SHA-256, so a
// changed or tampered upstream file is refused rather than installed.
// Re-running checks what is already there and only downloads what is missing
// or doesn't match.

import { mkdir, copyFile, readdir, readFile, rename, rm } from 'node:fs/promises'
import { createReadStream, createWriteStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { KOKORO_MODEL as KOKORO, WHISPER_MODEL as WHISPER, KOKORO_VOICES } from '../src/lib/voices.js'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '..', 'public')
const gpu = process.argv.includes('--gpu')
const lock = JSON.parse(await readFile(join(here, 'models.lock.json'), 'utf8'))

// Only the WebGPU set needs these larger files.
const GPU_ONLY = {
  [KOKORO]: ['onnx/model.onnx'],
  [WHISPER]: ['onnx/encoder_model.onnx', 'onnx/decoder_model_merged_q4.onnx'],
}

async function sha256(path) {
  const hash = createHash('sha256')
  try {
    await pipeline(createReadStream(path), hash)
  } catch (e) {
    if (e.code === 'ENOENT') return null
    throw e
  }
  return hash.digest('hex')
}

async function download(url, dest, want) {
  if ((await sha256(dest)) === want.sha256) return 'already there'
  await mkdir(dirname(dest), { recursive: true })
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  const tmp = `${dest}.part`
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp))
  if ((await sha256(tmp)) !== want.sha256) {
    await rm(tmp, { force: true })
    throw new Error(`Checksum mismatch, file not installed: ${url}`)
  }
  await rename(tmp, dest) // only complete, verified files get the real name
  return `${(want.size / 1e6).toFixed(1)} MB`
}

for (const { id } of KOKORO_VOICES) {
  if (!lock[KOKORO].files[`voices/${id}.bin`]) throw new Error(`Voice ${id} is missing from tools/models.lock.json`)
}

console.log(`cymface: fetching speech models${gpu ? ' (with WebGPU set)' : ''} into public/models`)
for (const [repo, { revision, files }] of Object.entries(lock)) {
  for (const [file, want] of Object.entries(files)) {
    if (!gpu && GPU_ONLY[repo]?.includes(file)) continue
    const dest = file.startsWith('voices/')
      ? join(out, 'models', 'kokoro-voices', file.slice('voices/'.length))
      : join(out, 'models', repo, file)
    process.stdout.write(`  ${repo}/${file} … `)
    console.log(await download(`https://huggingface.co/${repo}/resolve/${revision}/${file}`, dest, want))
  }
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
