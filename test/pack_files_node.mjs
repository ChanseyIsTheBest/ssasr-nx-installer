// ssasr-nx-installer (2026-11-25): game files packed as the page packs them (lib/lz4b.js pack(), test/pack_worker_node.mjs)
// into NAME.lz4b under an out folder with the game folder's paths, for a port run on a hard-link copy of the game folder
// (the port's tools/make_link_root.py) with them in place of the originals.
//   node test/pack_files_node.mjs <game folder> <out folder> <codec: lz4|lz4s|zxc> <path> [<path> ...] [--threads=N]
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { CODECS, pack, SUFFIX } from '../lib/lz4b.js';
import { workerPool } from '../lib/pool.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const [dir, out, codec, ...paths] = args;
const threads = Number((process.argv.find((a) => a.startsWith('--threads=')) || '--threads=8').slice(10));
const workers = await Promise.all(Array.from({ length: threads }, async () => {
  const w = new Worker(path.join(here, 'pack_worker_node.mjs'));
  return { post: (m, t) => w.postMessage(m, t), onMessage: (cb) => w.on('message', cb), w };
}));
const pool = workerPool(workers);
const compress = (bytes, c) => pool.run({ bytes, codec: c, level: CODECS[c].level, block: CODECS[c].block }, [bytes.buffer])
  .then((r) => r.bytes);
for (const p of paths) {
  const full = path.join(dir, p), size = fs.statSync(full).size;
  const file = {
    size,
    read: async (o, n) => {
      const fd = fs.openSync(full, 'r');
      try { const b = Buffer.alloc(n); const k = fs.readSync(fd, b, 0, n, o); return new Uint8Array(b.buffer, b.byteOffset, k); }
      finally { fs.closeSync(fd); }
    },
  };
  const target = path.join(out, p + SUFFIX);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const fd = fs.openSync(target, 'w');
  let n = 0;
  for await (const c of pack(file, compress, { codec, inFlight: threads * 4 })) { fs.writeSync(fd, c); n += c.length; }
  fs.closeSync(fd);
  console.log(`${p}: ${size} -> ${n} bytes (${(100 * n / size).toFixed(1)} %, ${codec})`);
}
workers.forEach((x) => x.w.terminate());
process.exit(0);
