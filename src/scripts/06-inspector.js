/* =============================================================================
 * 8 · INSPECTOR BAR
 * -----------------------------------------------------------------------------
 * Context-sensitive footer: cable depth editor, module info, or global stats.
 * ==========================================================================*/
/** Compact layout: the footer becomes a floating action bar for the current selection. */
function showInspCompact(el) {
  const ttl = m => m.el.querySelector('.ttl').textContent;
  const btn = (txt, label, fn, cls = 'sb-ic') => {
    const b = h('button', cls, ICON[txt] ? icon(txt) : txt); b.setAttribute('aria-label', label); b.title = label;
    b.onclick = ev => { ev.stopPropagation(); fn(ev); };
    return b;
  };
  if (selConn) {
    const c = selConn;
    el.style.setProperty('--mc', c.from.m.def.color);
    el.appendChild(h('div', 'sb-cable',
      `<span class="k" style="color:${c.from.m.def.color}">${esc(ttl(c.from.m) + ' · ' + c.from.j.label)}</span><span>→</span>` +
      `<span class="k">${esc(ttl(c.to.m) + ' · ' + (c.to.p ? c.to.p.label : c.to.j.label))}</span>` +
      (c.dly ? '<span class="lbl">· feedback</span>' : '')));
    const row = h('div', 'sb-row');
    row.appendChild(h('span', 'lbl', c.kind === 'sig' ? 'depth' : 'velocity'));
    const r = h('input', 'rg');
    r.type = 'range'; r.min = c.kind === 'sig' ? -1 : 0; r.max = 1; r.step = c.kind === 'sig' ? 0.001 : 0.01; r.value = c.amount;
    const v = h('span', 'k', c.amount.toFixed(2)); v.style.minWidth = '38px';
    r.addEventListener('input', () => { editDepth(c, +r.value); v.textContent = (+r.value).toFixed(2); });
    row.append(r, v);
    if (c.kind === 'sig') {
      row.append(btn('swap', 'invert depth', () => { editDepth(c, -c.amount, { merge: false }); showInsp(); }),
                 btn('1:1', 'full depth', () => { editDepth(c, 1, { merge: false }); showInsp(); }, ''));
    }
    row.append(btn('close', 'unplug cable', () => { disconnect(c); NATIVE.haptic('medium'); }, 'sb-ic danger'));
    el.appendChild(row);
  } else if (selSet.size > 1) {
    el.appendChild(h('div', 'sb-name', `<b>${selSet.size} modules</b><small>multi-select${viewUI.selectMode ? ' · tap headers to add / remove' : ''}</small>`));
    el.append(btn('dup', 'duplicate with cables', () => duplicateModules(selectedMods(), { cables: 'both' })),
              btn('trash', 'delete selection', () => removeModules(selectedMods()), 'sb-ic danger'),
              btn('close', 'clear selection', () => select(null)));
  } else if (selMod) {
    const m = selMod;
    el.style.setProperty('--mc', m.def.color);
    el.append(btn('prev', 'previous module', () => stepModule(-1)),
              h('div', 'sb-name', `<b style="color:${m.def.color}">${esc(ttl(m))}</b><small>${esc(m.def.desc || '')}</small>`),
              btn('next', 'next module', () => stepModule(1)),
              btn('focus', 'zoom to this module', () => focusModule(m)),
              btn('↔', 'browse module connections', () => sheet.openConnections(m)),
              btn('dup', 'duplicate', () => duplicateModules([m])),
              btn('dice', 'randomise all knobs', () => m.head.querySelector('[data-a=rnd]').click()),
              btn('trash', 'delete module', () => removeModules([m]), 'sb-ic danger'));
  }
}
function showInsp() {
  const el = $('#insp');
  el.innerHTML = '';
  el.classList.toggle('idle', !selConn && !selMod && !selSet.size);
  if (UIM.compact) return showInspCompact(el);

  /* --- a cable is selected: show source → destination and a depth slider --- */
  if (selConn) {
    const c   = selConn;
    const src = esc(c.from.m.el.querySelector('.ttl').textContent + ' · ' + c.from.j.label);
    const dst = esc(c.to.m.el.querySelector('.ttl').textContent + ' · ' +
                    (c.to.p ? c.to.p.label : c.to.j.label));

    el.appendChild(h('span', null,
      `<span class="k" style="color:${c.from.m.def.color}">${src}</span> → <span class="k">${dst}</span>` +
      (c.dly ? ' <span class="lbl" title="closes a feedback loop">· feedback (+3 ms)</span>' : '')));

    if (c.kind === 'sig') {
      el.appendChild(h('span', 'lbl', 'depth'));
      const r = h('input');
      r.type = 'range'; r.min = -1; r.max = 1; r.step = 0.001; r.value = c.amount;
      const v = h('span', 'k', c.amount.toFixed(2));
      r.addEventListener('input', () => {
        editDepth(c, +r.value);                     // coalesced into one step while dragging
        v.textContent = (+r.value).toFixed(2);
      });
      el.append(r, v);

      const inv = h('button', null, 'invert');
      inv.onclick = () => { editDepth(c, -c.amount, { merge: false }); showInsp(); };
      const one = h('button', null, '1:1');
      one.onclick = () => { editDepth(c, 1,         { merge: false }); showInsp(); };
      el.append(inv, one);

    } else {
      el.appendChild(h('span', 'lbl', 'velocity scale'));
      const r = h('input');
      r.type = 'range'; r.min = 0; r.max = 1; r.step = 0.01; r.value = c.amount;
      const v = h('span', 'k', c.amount.toFixed(2));
      r.addEventListener('input', () => {
        editDepth(c, +r.value);                     // coalesced into one step while dragging
        v.textContent = (+r.value).toFixed(2);
      });
      el.append(r, v);
    }

    const d = h('button', null, 'unplug ✕');
    d.onclick = () => disconnect(c);
    el.appendChild(d);
  /* --- several modules selected: group summary + quick actions --- */
} else if (selSet.size > 1) {
    el.appendChild(h('span', null, `<span class="k">${selSet.size}</span> modules selected`));
    el.appendChild(h('span', 'lbl',
      'Ctrl+C copy · Ctrl+D duplicate · Ctrl+Shift+D duplicate + cables · Del delete'));
    const b1 = h('button', null, 'duplicate + cables');
    b1.onclick = () => duplicateModules(selectedMods(), { cables: 'both' });
    const b2 = h('button', null, 'delete');
    b2.onclick = () => removeModules(selectedMods());
    el.append(b1, b2);
  /* --- a module is selected: show its description --- */
  } else if (selMod) {
    const nm = esc(selMod.el.querySelector('.ttl').textContent);
    el.appendChild(h('span', null,
      `<span class="k" style="color:${selMod.def.color}">${nm}</span> — ${selMod.def.desc || ''}`));
    el.appendChild(h('span', 'lbl',
      `${selMod.ins.length} in · ${selMod.outs.length} out · ${selMod.plist.length} params`));

  /* --- nothing selected: hint + patch statistics --- */
  } else {
    el.appendChild(h('span', null,
      `drag an <b style="color:#cfe0f5">output</b> onto an input or a knob · ` +
      `<span class="k">${modules.length}</span> modules · ` +
      `<span class="k">${conns.length}</span> cables · ${AC ? (AC.sampleRate / 1000).toFixed(1) + 'kHz' : 'audio off'}`));
  }
}
