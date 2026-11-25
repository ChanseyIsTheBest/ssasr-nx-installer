// ssasr-nx-installer (2026-11-25, the user: "zxc compress the movies and l4z compress all other game files unless zxc
// gives a sig better result"): every file of a game folder packed both ways as the page packs it (lib/lz4b.js pack(),
// test/pack_worker_node.mjs: LZ4 HC 9 in 256 KB blocks, ZXC 7 in 512 KB blocks) and the sizes written to a CSV
// (path, size, lz4, zxc), with a summary by folder and extension. Nothing is written but the CSV.
//   node test/codec_compare_node.mjs <game folder> <out.csv> [--threads=N] [--min=4096]
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { CODECS, pack } from '../lib/lz4b.js';
import { workerPool } from '../lib/pool.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const [dir, outCsv] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const opt = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const threads = Number(opt('threads', 8)), min = Number(opt('min', 4096));

const workers = await Promise.all(Array.from({ length: threads }, async () => {
  const w = new Worker(path.join(here, 'pack_worker_node.mjs'));
  return { post: (m, t) => w.postMessage(m, t), onMessage: (cb) => w.on('message', cb), w };
}));
const pool = workerPool(workers);
const compress = (bytes, codec) =>
  pool.run({ bytes, codec, level: CODECS[codec].level, block: CODECS[codec].block }, [bytes.buffer]).then((r) => r.bytes);

const files = fs.readdirSync(dir, { recursive: true }).map(String)
  .filter((p) => fs.statSync(path.join(dir, p)).isFile()).sort();
const asFile = (full, size) => ({
  size,
  read: async (offset, length) => {
    const fd = fs.openSync(full, 'r');
    try {
      const b = Buffer.alloc(length);
      const n = fs.readSync(fd, b, 0, length, offset);
      return new Uint8Array(b.buffer, b.byteOffset, n);
    } finally { fs.closeSync(fd); }
  },
});
async function packedSize(f, codec) {
  let n = 0;
  for await (const c of pack(f, compress, { codec, inFlight: threads * 4 })) n += c.length;
  return n;
}
const rows = [];
const t0 = Date.now();
let done = 0, bytes = 0;
for (const p of files) {
  const full = path.join(dir, p), size = fs.statSync(full).size;
  const rel = p.split(path.sep).join('/');
  if (size < min) { rows.push([rel, size, size, size]); continue; }
  const f = asFile(full, size);
  const [l, z] = [await packedSize(f, 'lz4'), await packedSize(f, 'zxc')];
  rows.push([rel, size, l, z]);
  bytes += size;
  if (++done % 500 === 0) console.log(`${done} files, ${(bytes / 1048576).toFixed(0)} MB, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
fs.writeFileSync(outCsv, 'path,size,lz4,zxc\n' + rows.map((r) => r.join(',')).join('\n') + '\n');
const groups = new Map();
for (const [p, s, l, z] of rows) {
  const parts = p.split('/');
  const key = (parts.length > 2 ? parts.slice(0, 3).join('/') : parts.slice(0, -1).join('/')) + ' *' + path.extname(p).toLowerCase();
  const g = groups.get(key) || { n: 0, s: 0, l: 0, z: 0 };
  g.n++; g.s += s; g.l += l; g.z += z;
  groups.set(key, g);
}
const mb = (x) => (x / 1048576).toFixed(1);
console.log('group, files, MB, LZ4 MB (%), ZXC MB (%), ZXC smaller than LZ4 by');
for (const [k, g] of [...groups].sort((a, b) => b[1].s - a[1].s))
  console.log(`${k}, ${g.n}, ${mb(g.s)}, ${mb(g.l)} (${(100 * g.l / g.s).toFixed(1)} %), ${mb(g.z)} (${(100 * g.z / g.s).toFixed(1)} %), ${(100 * (1 - g.z / g.l)).toFixed(1)} %`);
workers.forEach((x) => x.w.terminate());
console.log(`${files.length} files in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(0);
