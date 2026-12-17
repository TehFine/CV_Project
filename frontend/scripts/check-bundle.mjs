import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { resolve } from 'node:path'

const dist = resolve('dist')
const manifest = JSON.parse(readFileSync(resolve(dist, '.vite/manifest.json'), 'utf8'))
const seen = new Set()
function visit(key) {
  if (seen.has(key)) return
  seen.add(key)
  for (const dependency of manifest[key].imports ?? []) visit(dependency)
}

visit('index.html')
let raw = 0
let compressed = 0
for (const key of seen) {
  const file = manifest[key].file
  if (!file.endsWith('.js')) continue
  const bytes = readFileSync(resolve(dist, file))
  raw += bytes.length
  compressed += gzipSync(bytes).length
}
console.log('JavaScript tải tĩnh từ index.html', raw, 'byte, gzip', compressed, 'byte')
if (raw >= 500_000 || compressed >= 200_000) {
  throw new Error('JavaScript ban đầu vượt giới hạn 500 kB hoặc 200 kB gzip.')
}
