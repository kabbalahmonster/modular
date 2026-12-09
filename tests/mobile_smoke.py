#!/usr/bin/env python3
"""
Touch / mobile smoke tests for MODULAR.  Drives real touch input (CDP Input.dispatchTouchEvent)
in Chromium device emulation and checks the behaviours described in README § 18.

    pip install playwright && playwright install chromium
    python3 tests/mobile_smoke.py              # runs against ../index.html (file://)
    python3 tests/mobile_smoke.py http://localhost:8080/   # or a served build

Exit code 0 = all checks passed.  Coordinates are CSS pixels; taps on the same spot are spaced
> 350 ms apart (two quick taps are a double-tap = zoom-to-module).
"""
import pathlib, sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else (pathlib.Path(__file__).resolve().parent.parent / 'index.html').as_uri()
FAILS = []


def check(name, cond, extra=''):
    print(('PASS  ' if cond else 'FAIL  ') + name + (('   ' + str(extra)) if extra != '' else ''))
    if not cond:
        FAILS.append(name)


class Touch:
    """Multi-touch via the DevTools protocol (Playwright's touchscreen can only tap)."""
    def __init__(self, ctx, pg):
        self.cdp, self.pg = ctx.new_cdp_session(pg), pg

    def send(self, kind, pts):
        self.cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})

    def drag(self, x0, y0, x1, y1, steps=12, hold=0, release=True):
        self.send('touchStart', [(x0, y0)])
        if hold:
            self.pg.wait_for_timeout(hold)
        for i in range(1, steps + 1):
            t = i / steps
            self.send('touchMove', [(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)])
            self.pg.wait_for_timeout(8)
        if release:
            self.send('touchEnd', [])

    def pinch(self, cx, cy, d0, d1, steps=10):
        two = lambda d: [(cx - d / 2, cy), (cx + d / 2, cy)]
        self.send('touchStart', two(d0))
        for i in range(1, steps + 1):
            self.send('touchMove', two(d0 + (d1 - d0) * i / steps))
            self.pg.wait_for_timeout(10)
        self.send('touchEnd', [])


def phone(p, w=390, h=844):
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, has_touch=True, is_mobile=True)
    pg = ctx.new_page()
    pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    pg.on('console', lambda m: pg.errs.append(m.text) if m.type == 'error' else None)
    pg.goto(URL)
    pg.wait_for_timeout(400)
    return b, ctx, pg


def jack(pg, mod, kind, i=0):
    return pg.evaluate(f"(()=>{{const m=modules.find(m=>m.type==='{mod}');const r=m.{kind}[{i}].el.querySelector('.plug').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]}})()")


with sync_playwright() as p:
    # ---------------------------------------------------------------- layout modes
    b, ctx, pg = phone(p)
    check('phone gets touch+compact', pg.evaluate("UIM.touch && UIM.compact && !UIM.land"))
    pg.tap('[data-p=acid]'); pg.wait_for_timeout(1800)
    check('rack loaded & playing', pg.evaluate("modules.length") == 10 and pg.evaluate("transport.playing"))
    check('overview is semantic-zoom (LOD)', pg.evaluate("view.lod"))
    check('no module overlaps after load', pg.evaluate("""(()=>{for(const a of modules)for(const c of modules){if(a.id<c.id&&a.x<c.x+c.w&&a.x+a.w>c.x&&a.y<c.y+c.el.offsetHeight&&a.y+a.el.offsetHeight>c.y)return false}return true})()"""))
    T = Touch(ctx, pg)

    # ---------------------------------------------------------------- gestures
    z0 = pg.evaluate("view.z")
    T.pinch(195, 500, 60, 200); pg.wait_for_timeout(100)
    check('pinch zooms in', pg.evaluate("view.z") > z0 * 2, pg.evaluate("view.z"))
    pg.evaluate("fitView()"); pg.wait_for_timeout(200)
    x0 = pg.evaluate("view.x"); T.drag(100, 700, 200, 700, steps=6); pg.wait_for_timeout(700)
    check('background drag pans (with glide)', pg.evaluate("view.x") - x0 > 80)
    # Re-center after the inertia test. Newer Chromium releases can carry the
    # glide farther than the original fixed coordinates assumed, leaving the
    # filter under the dock or outside the visual viewport.
    pg.evaluate("fitView()"); pg.wait_for_timeout(500)
    c = pg.evaluate("(()=>{const m=modules.find(m=>m.type==='filter');const r=m.el.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()")
    pg.touchscreen.tap(*c); pg.wait_for_timeout(400)
    check('tap selects a module', pg.evaluate("selMod&&selMod.type==='filter'"))
    pg.touchscreen.tap(*c); pg.wait_for_timeout(60); pg.touchscreen.tap(*c); pg.wait_for_timeout(900)
    check('double-tap zooms to the module', pg.evaluate("view.z") > 0.9, pg.evaluate("view.z"))

    # ---------------------------------------------------------------- knobs
    kn = pg.evaluate("(()=>{const p=modules.find(m=>m.type==='filter').plist.find(p=>p.label==='Reso');const r=p.el.getBoundingClientRect();return [r.left+r.width/2,r.top+20,p.value]})()")
    T.drag(kn[0], kn[1], kn[0] + 6, kn[1] - 60, steps=10); pg.wait_for_timeout(100)
    v = pg.evaluate("modules.find(m=>m.type==='filter').plist.find(p=>p.label==='Reso').value")
    check('vertical drag turns a knob', abs(v - kn[2]) > 1, (kn[2], v))
    vx = pg.evaluate("view.x"); T.drag(kn[0], kn[1], kn[0] - 80, kn[1] + 6, steps=10)
    check('sideways swipe on a knob pans instead', abs(pg.evaluate("view.x") - vx) > 40 and pg.evaluate("modules.find(m=>m.type==='filter').plist.find(p=>p.label==='Reso').value") == v)
    pg.touchscreen.tap(kn[0], kn[1]); pg.wait_for_timeout(350)
    check('tap on a knob opens the editor popover', pg.evaluate("pop.isOpen()"))
    pg.evaluate("pop.close()")

    # ---------------------------------------------------------------- patching
    pg.evaluate("""(()=>{[...modules].forEach(removeModule);addModule('osc',0,0);addModule('filter',300,0);addModule('echo',300,330)})()""")
    pg.wait_for_timeout(500); pg.evaluate("fitView()"); pg.wait_for_timeout(500)
    o, i = jack(pg, 'osc', 'outs'), jack(pg, 'filter', 'ins')
    T.drag(o[0], o[1], i[0], i[1] + 30, steps=14); pg.wait_for_timeout(200)     # ends 30 px BELOW the jack: the cable tip is lifted
    check('drag-patch with lifted snapping tip', pg.evaluate("conns.length") == 1)
    o2, i2 = jack(pg, 'filter', 'outs'), jack(pg, 'echo', 'ins')
    pg.touchscreen.tap(*o2); pg.wait_for_timeout(350)
    check('tap an output arms tap-to-patch', pg.evaluate("patchArm.active()"))
    pg.touchscreen.tap(*i2); pg.wait_for_timeout(400)
    check('tap an input completes the cable', pg.evaluate("conns.length") == 2 and not pg.evaluate("patchArm.active()"))
    pg.touchscreen.tap(*i2); pg.wait_for_timeout(350)
    check('tapping a connected input lists its cables', pg.evaluate("pop.isOpen()"))
    pg.evaluate("pop.close()")
    pg.evaluate("select(modules.find(m=>m.type==='filter'));sheet.openConnections(selMod)"); pg.wait_for_timeout(450)
    check('connection browser lists selected module routes', pg.locator('#sv-connections .cx-row').count() == 2)
    check('connection browser exposes touch-safe unplug actions', pg.evaluate("document.querySelector('#sv-connections .cx-cut').getBoundingClientRect().width") >= 44)
    pg.tap('#sh-x'); pg.wait_for_timeout(350)

    # ---------------------------------------------------------------- sheets, dock, undo
    n0 = pg.evaluate("modules.length")
    pg.tap('[data-dk=add]'); pg.wait_for_timeout(500)
    pg.fill('.add-search', 'growl'); pg.wait_for_timeout(100)
    check('module search filters the scalable Add sheet', pg.locator('.add-item:not(.hide) .add-t').count() == 1)
    pg.tap('.add-item:not(.hide) .add-fav'); pg.wait_for_timeout(200)
    check('module favorites persist locally', pg.evaluate("JSON.parse(localStorage.mod_module_favs).includes('growl')"))
    pg.fill('.add-search', 'oscillator'); pg.wait_for_timeout(100); pg.tap('.add-item:not(.hide) .add-t >> nth=0'); pg.wait_for_timeout(900)
    check('Add sheet adds & selects a module', pg.evaluate("modules.length") == n0 + 1 and pg.evaluate("!!selMod"))
    pg.tap('#undo'); pg.wait_for_timeout(300)
    check('undo button', pg.evaluate("modules.length") == n0)
    pg.tap('[data-dk=rack]'); pg.wait_for_timeout(500)
    check('Rack sheet lists every module', pg.evaluate("document.querySelectorAll('#sv-rack .rk').length") == n0)
    pg.tap('#sh-x'); pg.wait_for_timeout(400)
    was = pg.evaluate("transport.playing")
    pg.tap('[data-dk=play]'); pg.wait_for_timeout(300)
    check('dock play toggles the transport', pg.evaluate("transport.playing") != was)

    # ---------------------------------------------------------------- piano
    pg.evaluate("addModule('keys',900,0)"); pg.wait_for_timeout(300)
    pg.evaluate("window.__n=[];const k=modules.find(m=>m.type==='keys');const o=k.noteOn;k.noteOn=(n,v)=>{__n.push(n);o(n,v)};0")
    pg.tap('[data-dk=keys]'); pg.wait_for_timeout(600)
    kb = pg.evaluate("(()=>{const r=document.getElementById('pnkeys').getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()")
    T.send('touchStart', [(kb[0] + 20, kb[1] + kb[3] - 20), (kb[0] + 100, kb[1] + kb[3] - 20)]); pg.wait_for_timeout(80); T.send('touchEnd', [])
    check('piano plays chords (multi-touch)', len(pg.evaluate("__n")) >= 2, pg.evaluate("__n"))
    check('no console errors', not pg.errs, pg.errs)
    b.close()

    # ---------------------------------------------------------------- landscape + tablet + desktop
    b, ctx, pg = phone(p, 844, 390)
    check('landscape phone uses the rail layout', pg.evaluate("UIM.land && UIM.compact"))
    pg.tap('[data-p=drums]'); pg.wait_for_timeout(1500)
    r = pg.evaluate("(()=>{const d=document.getElementById('dock').getBoundingClientRect(),s=document.getElementById('stage').getBoundingClientRect();return [d.width,s.left,s.width]})()")
    check('dock rail left, stage fills the rest', r[0] < 80 and abs(r[1] - r[0]) < 2 and r[2] > 700, r)
    b.close()
    b, ctx, pg = phone(p, 1180, 820)
    check('iPad landscape uses the compact layout', pg.evaluate("UIM.compact && !UIM.land"))
    b.close()
    # Width matrix catches crowded transport/dock regressions and old/split-screen phones.
    for w, h in [(320, 568), (360, 740), (430, 932)]:
        b, ctx, pg = phone(p, w, h)
        dims = pg.evaluate("""(()=>{const bar=document.getElementById('bar'),dock=[...document.querySelectorAll('.dk')].map(x=>x.getBoundingClientRect());return {bar:[bar.scrollWidth,bar.clientWidth],dock:dock.map(r=>[r.width,r.height]),vv:getComputedStyle(document.documentElement).getPropertyValue('--vvh')}})()""")
        check(f'{w}px transport fits viewport', dims['bar'][0] <= dims['bar'][1] + 1, dims['bar'])
        check(f'{w}px dock targets remain usable', min(r[0] for r in dims['dock']) >= 44 and min(r[1] for r in dims['dock']) >= 44, dims['dock'])
        check(f'{w}px visual viewport height is tracked', dims['vv'].strip().endswith('px'), dims['vv'])
        b.close()
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 1440, 'height': 900}); pg.goto(URL); pg.wait_for_timeout(300)
    check('desktop keeps the classic layout', pg.evaluate("!UIM.compact && !UIM.touch && getComputedStyle(document.getElementById('palette')).display!=='none'"))
    b.close()

print('\n%d failure(s)' % len(FAILS) if FAILS else '\nALL PASSED')
sys.exit(1 if FAILS else 0)
