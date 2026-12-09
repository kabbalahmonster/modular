/* =============================================================================
 * 12 · PALETTE
 * -----------------------------------------------------------------------------
 * One button per module type. Click = drop in the middle of the view,
 * drag = place where you release. Edit ORDER to re-order / hide module types.
 * ==========================================================================*/
const PALETTE = [
  ['sound',   ['osc', 'poly', 'drum', 'grains', 'keys']],
  ['control', ['seq', 'env', 'lfo']],
  ['fx',      ['filter', 'growl', 'crush', 'smash', 'shift', 'stutter', 'pump', 'swarm', 'space', 'resonate', 'glacier', 'echo', 'rev']],
  ['mix',     ['vca', 'mix', 'scope', 'out']]
];
const ORDER = PALETTE.flatMap(g => g[1]);          // every module type, in palette order
const GROUP_OF = Object.fromEntries(PALETTE.flatMap(([g, ts]) => ts.map(t => [t, g])));
ORDER.forEach((type, i) => {
  const d = DEFS[type];
  if (i === 0 || GROUP_OF[ORDER[i - 1]] !== GROUP_OF[type]) $('#palette').appendChild(ht('div', 'pgrp', GROUP_OF[type]));
  const b = h('div', 'pbtn',
    `<span class="g" style="color:${d.color}">${d.glyph}</span><span class="t">${d.name}</span>`);
  b.title = d.name + ' — ' + (d.desc || '') + '  (click or drag in)';

  /* click: place near the centre of the viewport, with a little scatter */
  b.addEventListener('click', () => {
    const r = stage.getBoundingClientRect();
    const p = s2w(r.left + r.width * .5 - d.w * .5 * view.z + rnd(60, -60),
                  r.top + r.height * .35 + rnd(60, -60));
    select(addModule(type, p.x, p.y));
  });

  /* drag: create on first movement, then follow the pointer */
  b.addEventListener('pointerdown', e => {
    const st0 = { x: e.clientX, y: e.clientY };
    let made = null;
    const mv = ev => {
      if (!made && Math.hypot(ev.clientX - st0.x, ev.clientY - st0.y) > 8) {
        const p = s2w(ev.clientX - 40, ev.clientY - 10);
        made = addModule(type, p.x, p.y);
        select(made);
      }
      if (made) {
        const p = s2w(ev.clientX - 40, ev.clientY - 10);
        made.x = p.x; made.y = p.y;
        made.el.style.left = p.x + 'px';
        made.el.style.top  = p.y + 'px';
        wiresDirty = true;
      }
    };
    const up = () => { window.removeEventListener('pointermove', mv);
                       window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  });

  $('#palette').appendChild(b);
});
