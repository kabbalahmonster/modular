/* =============================================================================
 * 15.5 · SHARE LINKS
 * -----------------------------------------------------------------------------
 * URL FORMAT   <page url>#p=<z|j>.<base64url>
 *     z = deflate-raw compressed JSON,  j = plain JSON (no CompressionStream)
 *
 * PACKED JSON  { v:1, b:bpm,
 *                m:[ [type, x, y, collapsed, {paramId:value…}, state] … ],
 *                c:[ [fromModIdx, fromJack, toModIdx, jackId|'#paramId', depth] … ] }
 *   - only params that differ from their default are stored
 *   - modules are referenced by array index, not id
 *   - unpack() expands this back into a normal schema-v2 patch, so everything
 *     downstream (importFragment, migrate, history) is unchanged.
 *
 * SAFETY: the data comes from a link, so it is treated as hostile: size caps
 * while inflating, module/cable caps, unknown types are skipped, and param
 * values are validated in importFragment.
 * ==========================================================================*/
 const SHARE = (() => {
  const VERSION = 2;                   // v2 = SEQ state uses the compact def.pack() codec
  const MAX_RAW = 2e6;                 // max decompressed bytes
  const MAX_MODS = 200, MAX_CABLES = 2000;
  /* ---- base64url <-> bytes (chunked so big arrays don't blow the call stack) ---- */
  const b64 = {
    enc(bytes) {
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000)
        s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },
    dec(str) {
      str = str.replace(/-/g, '+').replace(/_/g, '/');
      while (str.length % 4) str += '=';
      const bin = atob(str), out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
  };
  const HAS_CS = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
  async function deflate(bytes) {
    const cs = new CompressionStream('deflate-raw');
    const w = cs.writable.getWriter();
    w.write(bytes).catch(() => {}); w.close().catch(() => {});
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
  }


  /** Inflate with a hard output cap (protects against decompression bombs). */
  async function inflate(bytes) {
    const ds = new DecompressionStream('deflate-raw');
    const w = ds.writable.getWriter();
    w.write(bytes).catch(() => {}); w.close().catch(() => {});
    const rd = ds.readable.getReader(), chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      total += value.length;
      if (total > MAX_RAW) { rd.cancel(); throw new Error('shared patch too large'); }
      chunks.push(value);
    }

    const out = new Uint8Array(total);
    let o = 0;
    chunks.forEach(c => { out.set(c, o); o += c.length; });
    return out;
  }


    /** Song → compact form. Module ids become indices (same trick as cables). */
    function packSong(idx) {
    const s = song.snapshot(true);
    const t = Object.entries(s.tracks).filter(([id, c]) => idx.has(id) && c.length)
      .map(([id, c]) => [idx.get(id), c.map(x => [x.s, x.l, x.b])]);
    /* scenes: [name, kind, bars, flags(sweep|roll|gap|stutter), [[modIdx, bank]…]] */
    const sidx = new Map(s.scenes.map((x, i) => [x.id, i]));
    const sc = s.scenes.map(x => [x.name, SCENE_KIND_LIST.indexOf(x.kind), x.bars,
      (x.sweep ? 1 : 0) | (x.fx.roll ? 2 : 0) | (x.fx.gap ? 4 : 0) | (x.fx.stutter ? 8 : 0),
      Object.entries(x.seq).filter(([id]) => idx.has(id)).map(([id, b]) => [idx.get(id), b])]);
    /* lanes: [modIdx, paramId, home, [[sceneIdx, value]…]] */
    const ln = s.lanes.filter(L => idx.has(L.key.split('.')[0])).map(L => {
      const [mid, pid] = [L.key.slice(0, L.key.indexOf('.')), L.key.slice(L.key.indexOf('.') + 1)];
      return [idx.get(mid), pid, sig4(L.home), Object.entries(L.vals).map(([sid, v]) => [sidx.get(sid), sig4(v)])];
    });
    if (!t.length && !sc.length && !s.on && !s.loop && s.bars === 8) return undefined;
    return { o: s.on ? 1 : 0, l: s.loop ? 1 : 0, n: s.bars, t: t.length ? t : undefined,
             sc: sc.length ? sc : undefined, ln: ln.length ? ln : undefined };
  }


  /**
   * Live rack -> compact JSON string.
   * @param {object} [opt]  measurement switches: {noState, noParams, noCables}
   */
   function pack(opt = {}) {
    const idx = new Map(modules.map((m, i) => [m.id, i]));
    return JSON.stringify({
      v: VERSION,
      b: transport.bpm,
      m: modules.map(m => {
        const p = {};
        if (!opt.noParams) {
          m.plist.forEach(q => {
            // 4 significant digits is finer than knob drag resolution (~0.1% of range)
            if (sig4(q.value) !== sig4(q.def)) p[q.id] = sig4(q.value);
          });
        }
        let s = null;
        if (!opt.noState) s = m.def.pack ? m.def.pack(m) : (m.def.save ? m.def.save(m) : null);
        return [m.type, Math.round(m.x), Math.round(m.y),
                m.el.classList.contains('col') ? 1 : 0, p, s];
      }),
      c: opt.noCables ? [] : conns.map(c => [
        idx.get(c.from.m.id), c.from.j.id, idx.get(c.to.m.id),
        c.to.p ? '#' + c.to.p.id : c.to.j.id, Math.round(c.amount * 1000) / 1000]),
      sg: opt.noState ? undefined : packSong(idx),
      ms: masterSnapshot()
    });
  }
  const sig4 = v => (typeof v === 'number' ? Number(v.toPrecision(4)) : v);
  /** Compact song → restore() format (validated again by song.restore). */
  function unpackSong(g) {
    const arr = x => (Array.isArray(x) ? x : []);
    const scenes = arr(g.sc).slice(0, MAX_SCENES).map((x, i) => {
      x = arr(x); const f = +x[3] || 0;
      return { id: 's' + (i + 1), name: String(x[0] == null ? '' : x[0]), kind: SCENE_KIND_LIST[+x[1]] || 'verse',
               bars: +x[2] || 8, sweep: !!(f & 1), fx: { roll: !!(f & 2), gap: !!(f & 4), stutter: !!(f & 8) },
               seq: Object.fromEntries(arr(x[4]).map(([mi, b]) => ['m' + ((+mi | 0) + 1), b])) };
    });
    const lanes = arr(g.ln).slice(0, MAX_LANES).map(x => {
      x = arr(x);
      return { key: 'm' + ((+x[0] | 0) + 1) + '.' + String(x[1]), home: x[2],
               vals: Object.fromEntries(arr(x[3]).map(([si, v]) => ['s' + ((+si | 0) + 1), v])) };
    });
    return { on: !!g.o, loop: !!g.l, bars: +g.n || 8, scenes, lanes,
      tracks: Object.fromEntries(arr(g.t).map(([i, cl]) =>
        ['m' + ((+i | 0) + 1), arr(cl).map(([s, l, b]) => ({ s, l, b }))])) };
  }
  /** Compact JSON string -> schema-v2 patch (throws on anything malformed). */
  function unpack(json) {
    const o = JSON.parse(json);
    if (!o || (o.v !== 1 && o.v !== 2) || !Array.isArray(o.m)) throw new Error('unsupported share format');
    const cs = Array.isArray(o.c) ? o.c : [];
    if (o.m.length > MAX_MODS || cs.length > MAX_CABLES) throw new Error('shared patch too large');
    const num = v => (Number.isFinite(+v) ? +v : 0);
    return {
      v: SCHEMA, kind: 'patch', bpm: num(o.b) || 120,
      mods: o.m.map((r, i) => {
        const def = DEFS[r[0]];
        // Packed state goes through def.unpack; state already in save() format ({banks}/{steps})
        // is used as-is. Detecting the shape (not just the version) also rescues links made by
        // an earlier encoder that wrote packed state under v:1.
        const raw = r[5];
        const saved = raw && typeof raw === 'object' && ('banks' in raw || 'steps' in raw);
        const s = (raw && !saved && def && def.unpack) ? def.unpack(raw) : (raw || null);
        return { id: 'm' + (i + 1), t: String(r[0]), x: num(r[1]), y: num(r[2]),
                 c: r[3] ? 1 : 0, p: (r[4] && typeof r[4] === 'object') ? r[4] : {}, s };
      }),
      cs: cs.map(c => ({ f: ['m' + (c[0] + 1), String(c[1])],
                         t: ['m' + (c[2] + 1), String(c[3])], a: num(c[4]) })),
                         song: o.sg ? unpackSong(o.sg) : undefined,
      master: o.ms
    };
  }
  return {
    /** Build a share URL for the current rack. */
    async makeUrl() {
      const raw = new TextEncoder().encode(pack());
      const body = HAS_CS ? 'z.' + b64.enc(await deflate(raw)) : 'j.' + b64.enc(raw);
      return (NATIVE.shareBase || location.href.split('#')[0]) + '#p=' + body;
    },
    /** Decode the "p=…" hash payload into a patch (or null if there isn't one). */
    async decode(hash) {
      const mt = /^#?p=([zj])\.([\w-]+)$/.exec(hash || '');
      if (!mt) return null;
      const bytes = b64.dec(mt[2]);
      if (mt[1] === 'z' && !HAS_CS) throw new Error('this browser cannot open compressed links');
      const raw = mt[1] === 'z' ? await inflate(bytes) : bytes;
      if (raw.length > MAX_RAW) throw new Error('shared patch too large');
      return unpack(new TextDecoder().decode(raw));
    },

        /** Console helper: `SHARE.report()` shows which part of the patch costs what. */
        async report() {
      const size = async o => (await deflate(new TextEncoder().encode(pack(o)))).length;
      const full = await size({});
      const row = async (name, o) => [name, full - await size(o)];
      const rows = [
        ['TOTAL deflated bytes', full],
        ['≈ URL characters', Math.round(full * 4 / 3)],
        await row('module state (sequencers)', { noState: true }),
        await row('parameter values',          { noParams: true }),
        await row('cables',                    { noCables: true })
      ];
      console.table(Object.fromEntries(rows));
    },
    /** Copy to the clipboard; falls back to execCommand, then to a prompt. */
    async copy(text) {
      try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* insecure ctx */ }
      try {
        const t = document.createElement('textarea');
        t.value = text; t.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(t); t.select();
        const ok = document.execCommand('copy');
        t.remove();
        if (ok) return true;
      } catch (e) { /* fall through */ }
      await uiPrompt('Copy this link:', text, { ok: 'Done', cancel: '', readonly: true });
      return false;
    }

  };
})();
