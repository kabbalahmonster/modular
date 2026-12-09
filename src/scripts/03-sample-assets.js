/* =============================================================================
 * 3.5 · LOCAL SAMPLE ASSETS
 * -----------------------------------------------------------------------------
 * Audio never leaves the device. Original files are content-addressed by SHA-256
 * and stored as Blobs in IndexedDB. Patches contain only small asset references.
 * Portable .modular files are store-only ZIPs containing patch.json + the exact
 * referenced files, so they can be moved to another browser or native wrapper.
 * ==========================================================================*/
const SAMPLE_ASSETS = (() => {
  const DB_NAME = 'modular-samples', STORE = 'assets', DB_VERSION = 1;
  const MAX_FILE = 50 * 1024 * 1024, MAX_BUNDLE = 256 * 1024 * 1024;
  const enc = new TextEncoder(), dec = new TextDecoder();
  let dbp = null;

  function open() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('local sample storage is unavailable'));
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const q = indexedDB.open(DB_NAME, DB_VERSION);
      q.onupgradeneeded = () => {
        if (!q.result.objectStoreNames.contains(STORE)) q.result.createObjectStore(STORE, { keyPath: 'hash' });
      };
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error || new Error('could not open sample storage'));
      q.onblocked = () => reject(new Error('sample storage upgrade is blocked by another tab'));
    });
    return dbp;
  }
  async function tx(mode, run) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode), s = t.objectStore(STORE);
      let out;
      try { out = run(s); } catch (e) { reject(e); return; }
      t.oncomplete = () => resolve(out);
      t.onerror = t.onabort = () => reject(t.error || new Error('sample storage failed'));
    });
  }
  const SHA_K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  function sha256Fallback(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input), bitLen = bytes.length * 8;
    const total = Math.ceil((bytes.length + 9) / 64) * 64, padded = new Uint8Array(total); padded.set(bytes); padded[bytes.length] = 0x80;
    const pv = new DataView(padded.buffer); pv.setUint32(total - 8, Math.floor(bitLen / 0x100000000), false); pv.setUint32(total - 4, bitLen >>> 0, false);
    const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]), W = new Uint32Array(64);
    const rr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = pv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) { const a = W[i - 15], b = W[i - 2], s0 = rr(a,7)^rr(a,18)^(a>>>3), s1 = rr(b,17)^rr(b,19)^(b>>>10); W[i] = (W[i-16] + s0 + W[i-7] + s1) >>> 0; }
      let a=H[0],b=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
      for (let i = 0; i < 64; i++) { const s1=rr(e,6)^rr(e,11)^rr(e,25),ch=(e&f)^(~e&g),t1=(h+s1+ch+SHA_K[i]+W[i])>>>0,s0=rr(a,2)^rr(a,13)^rr(a,22),maj=(a&b)^(a&c)^(b&c),t2=(s0+maj)>>>0; h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0; }
      H[0]=(H[0]+a)>>>0;H[1]=(H[1]+b)>>>0;H[2]=(H[2]+c)>>>0;H[3]=(H[3]+d)>>>0;H[4]=(H[4]+e)>>>0;H[5]=(H[5]+f)>>>0;H[6]=(H[6]+g)>>>0;H[7]=(H[7]+h)>>>0;
    }
    return [...H].map(x => x.toString(16).padStart(8, '0')).join('');
  }
  async function sha256(data) {
    const b = data instanceof ArrayBuffer ? data : await data.arrayBuffer();
    if (window.crypto && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', b);
      return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
    }
    return sha256Fallback(b);                         // LAN HTTP is not a secure context
  }
  async function request(q) {
    return new Promise((resolve, reject) => {
      q.onsuccess = () => resolve(q.result || null);
      q.onerror = () => reject(q.error || new Error('sample storage request failed'));
    });
  }
  async function put(blob, meta = {}) {
    if (!(blob instanceof Blob)) throw new TypeError('sample must be a Blob');
    if (!blob.size || blob.size > MAX_FILE) throw new Error('sample must be between 1 byte and 50 MB');
    const hash = meta.hash || await sha256(blob);
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('invalid sample hash');
    if (meta.hash && await sha256(blob) !== hash) throw new Error('sample failed its integrity check');
    const old = await get(hash);
    const rec = {
      hash,
      name: String(meta.name || blob.name || old?.name || 'sample').slice(0, 180),
      type: String(meta.type || blob.type || old?.type || 'application/octet-stream').slice(0, 100),
      size: blob.size,
      created: old?.created || Date.now(),
      blob: blob.type ? blob : blob.slice(0, blob.size, meta.type || 'application/octet-stream')
    };
    await tx('readwrite', s => s.put(rec));
    return { hash: rec.hash, name: rec.name, type: rec.type, size: rec.size };
  }
  async function get(hash) {
    if (!/^[0-9a-f]{64}$/.test(String(hash || ''))) return null;
    const db = await open();
    const t = db.transaction(STORE, 'readonly');
    return request(t.objectStore(STORE).get(hash));
  }
  async function persist() {
    try { return !!(navigator.storage && navigator.storage.persist && await navigator.storage.persist()); }
    catch (e) { return false; }
  }
  async function stats() {
    const db = await open(), rows = await request(db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
    return { count: rows.length, bytes: rows.reduce((n, r) => n + (+r.size || 0), 0) };
  }
  async function prune(keepHashes) {
    const keep = new Set(keepHashes || []), db = await open();
    const keys = await request(db.transaction(STORE, 'readonly').objectStore(STORE).getAllKeys());
    const drop = keys.filter(k => !keep.has(k));
    if (drop.length) await tx('readwrite', s => drop.forEach(k => s.delete(k)));
    return drop.length;
  }

  function refs(patch) {
    const found = new Map();
    for (const m of (patch && Array.isArray(patch.mods) ? patch.mods : [])) {
      const a = m && m.s && m.s.asset;
      if (a && /^[0-9a-f]{64}$/.test(String(a.hash || ''))) found.set(a.hash, a);
    }
    return [...found.values()];
  }
  function hasRefs(patch) { return refs(patch).length > 0; }
  function safeName(s, fallback = 'patch') {
    const x = String(s || fallback).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_');
    return x || fallback;
  }

  function zip(files) {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
    const crc = d => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = table[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const body = [], central = []; let offset = 0;
    for (const file of files) {
      const name = enc.encode(file.name), data = file.data, sum = crc(data), size = data.length;
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(12, 33, true); lh.setUint32(14, sum, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true);
      body.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(14, 33, true); ch.setUint32(16, sum, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name); offset += 30 + name.length + size;
    }
    const cdSize = central.reduce((n, p) => n + p.length, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob([...body, ...central, new Uint8Array(end.buffer)], { type: 'application/vnd.modular.patch+zip' });
  }
  function unzip(buffer) {
    if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength || buffer.byteLength > MAX_BUNDLE) throw new Error('portable patch is empty or over 256 MB');
    const bytes = new Uint8Array(buffer), view = new DataView(buffer), files = new Map();
    let at = 0, count = 0;
    while (at + 4 <= bytes.length && view.getUint32(at, true) === 0x04034b50) {
      if (++count > 64 || at + 30 > bytes.length) throw new Error('portable patch contains too many files');
      const flags = view.getUint16(at + 6, true), method = view.getUint16(at + 8, true);
      const size = view.getUint32(at + 18, true), nlen = view.getUint16(at + 26, true), xlen = view.getUint16(at + 28, true);
      if (flags & 0x0008 || method !== 0) throw new Error('unsupported compressed portable patch');
      const dataAt = at + 30 + nlen + xlen, end = dataAt + size;
      if (end > bytes.length) throw new Error('truncated portable patch');
      const name = dec.decode(bytes.subarray(at + 30, at + 30 + nlen));
      if (!name || name.includes('..') || name.startsWith('/') || name.includes('\\')) throw new Error('unsafe portable patch path');
      files.set(name, bytes.slice(dataAt, end)); at = end;
    }
    return files;
  }

  async function exportPatch(patch, name = 'modular-patch') {
    const used = refs(patch), assets = [], files = [];
    if (used.length > 63) throw new Error('portable patches support at most 63 unique samples');
    for (const ref of used) {
      const rec = await get(ref.hash);
      if (!rec) throw new Error('missing local sample: ' + (ref.name || ref.hash.slice(0, 8)));
      const ext = /\.([a-z0-9]{1,8})$/i.exec(rec.name || '')?.[1] || 'audio';
      const path = 'assets/' + rec.hash + '.' + ext.toLowerCase();
      assets.push({ hash: rec.hash, name: rec.name, type: rec.type, size: rec.size, path });
      files.push({ name: path, data: new Uint8Array(await rec.blob.arrayBuffer()) });
    }
    if (files.reduce((n, f) => n + f.data.length, 0) > MAX_BUNDLE - 16 * 1024 * 1024) throw new Error('portable patch exceeds the 256 MB safety limit');
    const manifest = { type: 'modular-portable-patch', version: 1, created: Date.now(), patch, assets };
    const blob = zip([{ name: 'patch.json', data: enc.encode(JSON.stringify(manifest)) }, ...files]);
    await NATIVE.saveFile(blob, safeName(name) + '.modular');
    return used.length;
  }

  async function exportLibrary(patches, name = 'modular-library') {
    const all = new Map(); Object.values(patches || {}).forEach(p => refs(p).forEach(a => all.set(a.hash, a)));
    if (all.size > 63) throw new Error('portable libraries support at most 63 unique samples');
    const assets = [], files = [];
    for (const ref of all.values()) {
      const rec = await get(ref.hash);
      if (!rec) throw new Error('missing local sample: ' + (ref.name || ref.hash.slice(0, 8)));
      const ext = /\.([a-z0-9]{1,8})$/i.exec(rec.name || '')?.[1] || 'audio', path = 'assets/' + rec.hash + '.' + ext.toLowerCase();
      assets.push({ hash: rec.hash, name: rec.name, type: rec.type, size: rec.size, path });
      files.push({ name: path, data: new Uint8Array(await rec.blob.arrayBuffer()) });
    }
    if (files.reduce((n, f) => n + f.data.length, 0) > MAX_BUNDLE - 16 * 1024 * 1024) throw new Error('portable library exceeds the 256 MB safety limit');
    const manifest = { type: 'modular-portable-library', version: 1, created: Date.now(), patches, assets };
    await NATIVE.saveFile(zip([{ name: 'patch.json', data: enc.encode(JSON.stringify(manifest)) }, ...files]), safeName(name, 'modular-library') + '.modular');
    return all.size;
  }

  async function importPatch(file) {
    const files = unzip(await file.arrayBuffer()), raw = files.get('patch.json');
    if (!raw) throw new Error('portable patch has no patch.json');
    const manifest = JSON.parse(dec.decode(raw));
    const single = manifest && manifest.type === 'modular-portable-patch' && manifest.patch;
    const library = manifest && manifest.type === 'modular-portable-library' && manifest.patches && typeof manifest.patches === 'object';
    if (!manifest || manifest.version !== 1 || (!single && !library) || !Array.isArray(manifest.assets)) throw new Error('unsupported portable patch');
    for (const a of manifest.assets) {
      if (!a || !/^[0-9a-f]{64}$/.test(String(a.hash || '')) || typeof a.path !== 'string') throw new Error('invalid asset manifest');
      const data = files.get(a.path);
      if (!data || data.length !== a.size || data.length > MAX_FILE) throw new Error('missing or oversized bundled sample');
      await put(new Blob([data], { type: a.type || 'application/octet-stream' }), a);
    }
    return single ? manifest.patch : { type: 'modular-bundle', v: 1, patches: manifest.patches };
  }

  return { put, get, persist, stats, prune, refs, hasRefs, exportPatch, exportLibrary, importPatch, limits: { file: MAX_FILE, bundle: MAX_BUNDLE } };
})();
