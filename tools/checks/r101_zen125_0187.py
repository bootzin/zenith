"""0.18.7: Zen 1.25 (Little Zen, its settings window, its keys), layouts as
a display over plain tabs (the scroller first), every change between
layouts, Ctrl+Tab, the layout remembered, about:keyboard's search by keys
and its conflicts, and the walkthrough of 0.18.6.
Headless. Screenshots in argv[1]; part names after it run only those."""
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scenarios import Scene

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
OUT.mkdir(parents=True, exist_ok=True)
ONLY = set(sys.argv[2:])


def say(name, value):
    print(json.dumps({name: value}, ensure_ascii=False), flush=True)


def part(name):
    return not ONLY or name in ONLY


def snap(z, win, path):
    """Another chrome window (a little window, Zen's settings) drawn to a PNG."""
    import base64
    url = z.js(f"""const w = {win}; const c = document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas');
      c.width = w.innerWidth; c.height = w.innerHeight; const x = c.getContext('2d');
      x.drawWindow(w, 0, 0, c.width, c.height, 'rgb(255,0,255)', x.DRAWWINDOW_DRAW_VIEW | x.DRAWWINDOW_USE_WIDGET_LAYERS | x.DRAWWINDOW_DRAW_CARET);
      return c.toDataURL('image/png')""")
    if isinstance(url, str) and url.startswith("data:image/png;base64,"):
        Path(path).write_bytes(base64.b64decode(url.split(",", 1)[1]))


SETUP = r"""window.P = Services.prefs; window.sys = Services.scriptSecurityManager.getSystemPrincipal();
  window.zopen = (u, o = {}) => gBrowser.addTab(u, { triggeringPrincipal: sys, inBackground: true, ...o });
  window.zpage = n => `data:text/html,<title>${n}</title><body style="background:%23345;color:white;font:40px sans-serif">page ${n}`;
  window.zr = el => { if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
  window.L = window.ZenithLayouts; window.zbox = t => t.linkedBrowser?.closest('.browserSidebarContainer');
  window.zcol = (n, hue) => `data:text/html,<title>${n}</title><body style="margin:0;background:hsl(${hue},70%,45%);color:white;font:40px sans-serif">page ${n}`;
  // What the window shows at these points (pages included), as [r,g,b].
  window.zpix = async pts => { const snap = await window.browsingContext.currentWindowGlobal.drawSnapshot(null, 1, 'rgb(255,0,255)');
    const c = document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas'); c.width = snap.width; c.height = snap.height; const x = c.getContext('2d'); x.drawImage(snap, 0, 0);
    return pts.map(([px, py]) => [...x.getImageData(Math.round(px), Math.round(py), 1, 1).data.slice(0, 3)]); };
  // The page you're on: drawn, active, nothing over it of Zenith's.
  window.zseen = async () => { const t = gBrowser.selectedTab, b = zbox(t), r = b.getBoundingClientRect(), cs = getComputedStyle(b);
    const [px] = await zpix([[r.left + r.width / 2, r.top + r.height / 2]]);
    return { tab: t.label, rect: zr(b), vis: cs.visibility, active: t.linkedBrowser.docShellIsActive, px, split: gBrowser.tabpanels.getAttribute('zen-split-view'),
      strip: gBrowser.tabpanels.hasAttribute('zenith-strip'), marks: gBrowser.tabpanels.querySelectorAll('[zenith-col]').length, guard: L.guard() }; };
  window.zclean = async () => { L.set('dwindle'); await zth.sleep(300); while (gZenViewSplitter._data.length) gZenViewSplitter.removeGroup(0);
    for (const t of gBrowser.visibleTabs.filter(t => !t.pinned && !t.hasAttribute('zen-essential') && t !== gBrowser.selectedTab)) gBrowser.removeTab(t); await zth.sleep(500); };
  window.zawake = () => gBrowser.visibleTabs.filter(t => !t.pinned && !t.hasAttribute('zen-essential')).map(t => `${t.label}${t.hasAttribute('pending') || !t.linkedPanel ? ':zz' : ''}`);
  window.zcols = () => L.cols().map(c => c.map(t => t.label).join('/'));
  window.zshown = () => L.shown().map(t => `${t.label}@${zr(zbox(t))}`);
  window.zerrs = () => Services.console.getMessageArray().map(m => m.message ?? String(m)).filter(m => /Zenith|zenith|bar\.mjs/.test(m) && !/warn/i.test(m)).slice(-6).map(m => m.slice(0, 240));
  return !!window.ZenithLayouts"""

with Scene(headless=True) as z:
    z.js("window.resizeTo(1366, 740); await SessionStore.promiseAllWindowsRestored; await zth.sleep(3500); return 1")
    say("setup", z.js(SETUP))

    if part("smoke"):
        say("zen", z.js("return Services.appinfo.version + ' ' + AppConstants.MOZ_APP_VERSION_DISPLAY"))
        say("zenith on 1.25", z.js(r"""return { bars: document.querySelectorAll('.zenith-bar').length, layouts: !!window.ZenithLayouts, keys: !!window.ZenithKeys,
          little: typeof window.gZenLittleWindow, littleKey: (k => k && [k.getAttribute('key'), k.getAttribute('modifiers'), k.getAttribute('global')])(document.getElementById('zen-new-little-window')),
          links: ['zen.glance.activation-method', 'zen.splitView.link-activation-method', 'zen.little-window.link-activation-method'].map(p => `${p}=${P.getStringPref(p, '')}`),
          errors: zerrs() }"""))
        z.screenshot(str(OUT / "a-main.png"))

    if part("little"):
        say("Little Zen's window", z.js(r"""const { ZenLittleWindow } = ChromeUtils.importESModule('resource:///modules/zen/littlewindow/ZenLittleWindow.sys.mjs');
          P.setStringPref('zenith.bar.top', 'on'); await zth.sleep(1500); const mainBars = document.querySelectorAll('.zenith-bar').length;
          const w = ZenLittleWindow.open({ openerWindow: window, url: zpage('Little') }); window.zLittle = w;
          for (let i = 0; i < 60 && !(w.gBrowser && w.document.readyState === 'complete'); i++) await zth.sleep(200); await zth.sleep(4000);
          const d = w.document;
          return { mainBars, little: d.documentElement.hasAttribute('zen-little-window'), bars: d.querySelectorAll('.zenith-bar').length, strip: !!d.getElementById('zenith-strip-layer'), littleKey: (k => k && [k.getAttribute('key'), k.getAttribute('modifiers')])(document.getElementById('zen-new-little-window')), zenith: !!w.ZenithLayouts,
            size: [w.innerWidth, w.innerHeight], panels: zr.call(null, d.getElementById('tabbrowser-tabpanels')),
            errors: Services.console.getMessageArray().map(m => m.message ?? String(m)).filter(m => /Zenith/.test(m)).slice(-4).map(m => m.slice(0, 200)) }"""))
        snap(z, "window.zLittle", OUT / "b-little.png")
        z.js("window.zLittle?.close(); return 1")

    if part("strip"):
        z.js(r"""await zclean(); P.setStringPref('zenith.internal.layout.spaces', '{}'); P.clearUserPref('zenith.internal.layout.last');
          gBrowser.selectedTab.linkedBrowser.loadURI(Services.io.newURI(zcol('T0', 0)), { triggeringPrincipal: sys });
          window.zT = [gBrowser.selectedTab]; for (let i = 1; i < 6; i++) zT.push(zopen(zcol('T' + i, i * 60))); await zth.sleep(2500);
          for (const t of zT.slice(2)) gBrowser.discardBrowser(t, true); await zth.sleep(800); return 1""")
        say("first layout (nothing chosen)", z.js("return L.of()"))
        say("into the scroller", z.js(r"""L.set('scroller'); await zth.sleep(1500);
          return { splits: gZenViewSplitter._data.length, groups: gBrowser.tabs.filter(t => t.group).length, cols: zcols(), shown: zshown(), awake: zawake(), seen: await zseen() }"""))
        z.screenshot(str(OUT / "c-strip.png"))
        say("the pages in view, drawn (T0 red, T1 yellow)", z.js(r"""const out = {}; for (const t of L.shown()) { const r = zbox(t).getBoundingClientRect(); out[t.label] = (await zpix([[r.left + r.width / 2, r.top + r.height / 2]]))[0]; } return out"""))
        say("Alt+H three times", z.js(r"""const out = []; for (let i = 0; i < 3; i++) { L.focus('left'); await zth.sleep(900); out.push(`${gBrowser.selectedTab.label}: ${zshown().join(' ')}`); }
          return { out, awake: zawake() }"""))
        z.screenshot(str(OUT / "d-strip-right.png"))
        say("a link opened in front from T3: right of it; closed at once: back to T3", z.js(r"""const from = gBrowser.selectedTab;
          const t = gBrowser.addTab(zcol('N', 30), { triggeringPrincipal: sys }); gBrowser.selectedTab = t; await zth.sleep(900); const cols = zcols();
          gBrowser.removeTab(t); await zth.sleep(900); return { from: from.label, cols, after: gBrowser.selectedTab.label }"""))
        say("Alt+[ (into the column on the left), then Alt+.", z.js(r"""L.consumeOrExpel('left'); await zth.sleep(900); const a = { cols: zcols(), shown: zshown() };
          L.focus('up'); await zth.sleep(500); a.up = gBrowser.selectedTab.label; L.expel(); await zth.sleep(900); a.expelled = zcols(); return a"""))
        say("Alt+W, Alt+F, a gap dragged", z.js(r"""const t = gBrowser.selectedTab, out = {}; L.action(); await zth.sleep(500); out.w = zr(zbox(t));
          L.maximize(); await zth.sleep(500); out.f = zr(zbox(t)); L.maximize(); await zth.sleep(500);
          L.drag(t, L.dragFrom(t), 200, 0); await zth.sleep(500); out.dragged = zr(zbox(t)); L.even(); await zth.sleep(900); out.even = zr(zbox(t)); return out"""))
        say("Alt+drag T4 onto T3's bottom (stacked), then onto its right", z.js(r"""const a = zT[3], b = zT[4]; gBrowser.selectedTab = b; await zth.sleep(600);
          L.drop(b, a, 'bottom'); await zth.sleep(800); const out = { stacked: zcols(), shown: zshown() }; L.drop(b, a, 'right'); await zth.sleep(800); out.right = zcols(); return out"""))
        say("unloading the column you're on", z.js(r"""let n = 0; const count = () => n++; gBrowser.tabContainer.addEventListener('TabSelect', count); const before = gBrowser.selectedTab.label;
          gBrowser.explicitUnloadTabs([gBrowser.selectedTab]); await zth.sleep(1500); gBrowser.tabContainer.removeEventListener('TabSelect', count);
          return { before, now: gBrowser.selectedTab.label, selects: n, awake: zawake(), cards: [...document.querySelectorAll('#zenith-strip-layer .zenith-asleep-title')].map(x => x.textContent), seen: await zseen() }"""))
        say("on a pinned tab: the strip off; back: on", z.js(r"""const pin = zopen(zcol('Pin', 200)); gBrowser.pinTab(pin); gBrowser.selectedTab = pin; await zth.sleep(900);
          const off = await zseen(); gBrowser.selectedTab = zT[2]; await zth.sleep(900); const on = await zseen(); gBrowser.removeTab(pin); return { off, on }"""))
        say("the page area narrower (the sidebar opened)", z.js(r"""const before = zshown(); gBrowser.tabpanels.style.marginLeft = '200px'; await zth.sleep(700); const after = zshown(); gBrowser.tabpanels.style.marginLeft = ''; await zth.sleep(500); return { before, after }"""))

    if part("switch"):
        say("every change of layout, a split there", z.js(r"""await zclean(); const sp = [zopen(zcol('S1', 20)), zopen(zcol('S2', 160)), zopen(zcol('S3', 280))]; await zth.sleep(1500);
          gBrowser.selectedTab = sp[0]; await zth.sleep(300); gZenViewSplitter.splitTabs([sp[0], sp[1]], 'vsep', 0); await zth.sleep(900);
          const out = {}; for (const how of ['scroller', 'dwindle', 'master', 'monocle', 'scroller', 'monocle', 'master', 'dwindle']) {
            L.set(how); await zth.sleep(1200); const s = await zseen(); out[`${Object.keys(out).length + 1} ${how}`] = { split: gZenViewSplitter._data.map(d => d.tabs.map(t => t.label).join('+')).join(' '), cols: how === 'scroller' ? zcols() : undefined, on: s.tab, px: s.px, vis: s.vis, active: s.active, marks: s.marks, guard: s.guard }; }
          return out"""))
        say("Alt+Shift+Y walks back", z.js(r"""L.set('dwindle'); const out = []; for (let i = 0; i < 4; i++) { L.cycle(-1); await zth.sleep(400); out.push(L.of()); } L.set('dwindle'); return out"""))

    if part("ctrltab"):
        say("Ctrl+Tab's order after the scroller's moves", z.js(r"""await zclean(); P.setBoolPref('browser.ctrlTab.sortByRecentlyUsed', true);
          const t = [gBrowser.selectedTab]; for (let i = 1; i < 5; i++) t.push(zopen(zcol('C' + i, i * 70))); await zth.sleep(1200);
          for (const x of [t[1], t[2], t[3], t[4]]) { gBrowser.selectedTab = x; await zth.sleep(250); }
          L.set('scroller'); await zth.sleep(1200); L.focus('left'); await zth.sleep(600); L.focus('left'); await zth.sleep(600);
          const list = window.ctrlTab?.tabList?.map(x => x.label) ?? null; L.set('dwindle'); await zth.sleep(600);
          return { on: gBrowser.selectedTab.label, mru: list?.slice(0, 5) }"""))

    if part("windows"):
        say("a new window and a private one: the layout you chose last", z.js(r"""L.set('scroller'); await zth.sleep(500);
          const w = OpenBrowserWindow(); await new Promise(r => w.addEventListener('load', r, { once: true })); for (let i = 0; i < 50 && !w.ZenithLayouts; i++) await zth.sleep(200); await zth.sleep(2500);
          const p = OpenBrowserWindow({ private: true }); await new Promise(r => p.addEventListener('load', r, { once: true })); for (let i = 0; i < 50 && !p.ZenithLayouts; i++) await zth.sleep(200); await zth.sleep(2500);
          const out = { new: w.ZenithLayouts?.of(), private: p.ZenithLayouts?.of(), last: P.getStringPref('zenith.internal.layout.last', '') };
          w.close(); p.close(); L.set('dwindle'); return out"""))

    if part("glance"):
        for how in ["dwindle", "scroller"]:
            say(f"Glance, then another tab ({how})", z.js(r"""await zclean(); L.set(arguments[0]); const a = gBrowser.selectedTab; a.linkedBrowser.loadURI(Services.io.newURI(zcol('GA', 0)), { triggeringPrincipal: sys });
              const b = zopen(zcol('GB', 120)); await zth.sleep(1500);
              await gZenGlanceManager.openGlance({ url: zcol('Glanced', 240), clientX: 100, clientY: 100, width: 10, height: 10, triggeringPrincipal: sys }); await zth.sleep(1500);
              const open = { glance: !!document.querySelector('.browserSidebarContainer.zen-glance-overlay, [zen-glance-tab]'), tabs: gBrowser.tabs.filter(t => t.hasAttribute('zen-glance-tab')).length };
              gBrowser.selectedTab = b; await zth.sleep(1200); const away = await zseen(); const overlays = [...document.querySelectorAll('.zen-glance-overlay, #zen-glance-detached:not([hidden]), [zen-glance-background]')].map(e => `${e.localName}.${e.className}@${zr(e)}`);
              gBrowser.selectedTab = a; await zth.sleep(1500); const back = { glanceTabs: gBrowser.tabs.filter(t => t.hasAttribute('zen-glance-tab')).length, open: !!gZenGlanceManager._animating || gBrowser.tabs.some(t => t.hasAttribute('zen-glance-tab')) };
              try { gZenGlanceManager.closeGlance({ noAnimation: true }); } catch {} await zth.sleep(800);
              return { open, away, overlays, back }""", how))
            z.screenshot(str(OUT / f"e-glance-{how}.png"))
        say("Peek, then another tab", z.js(r"""await zclean(); L.set('dwindle'); const a = gBrowser.selectedTab; a.linkedBrowser.loadURI(Services.io.newURI(zcol('PA', 0)), { triggeringPrincipal: sys });
          const b = zopen(zcol('PB', 120)); await zth.sleep(1500); window.ZenithPeek.open(zcol('Peeked', 240), { x: 200, y: 200 }); await zth.sleep(2000);
          const host = document.getElementById('zen-glance-detached'); const was = { host: !!host, away: host?.hasAttribute('zenith-away'), rect: zr(host) };
          gBrowser.selectedTab = b; await zth.sleep(1200); const seen = await zseen();
          const after = { away: host?.hasAttribute('zenith-away'), vis: host && getComputedStyle(host).visibility, display: host && getComputedStyle(host).display, rect: zr(host),
            others: [...document.querySelectorAll('[class*=glance], [id*=glance]')].filter(e => e.getBoundingClientRect().width > 50 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none').map(e => `${e.localName}#${e.id}.${e.className}@${zr(e)}`) };
          return { was, seen, after }"""))
        z.screenshot(str(OUT / "f-peek-away.png"))
        z.js("try { window.ZenithPeek.close(); } catch {} return 1")

    if part("keys"):
        say("every key in the window, and where two share one", z.js(r"""const K = window.ZenithKeys, all = new Map(), add = (combo, who) => { if (!combo) return; (all.get(combo) ?? all.set(combo, []).get(combo)).push(who); };
          for (const k of document.querySelectorAll('key')) {
            if (k.id?.startsWith(K.STANDIN)) continue;
            if (k.getAttribute('disabled') === 'true' && !k.id?.startsWith('zenith-')) continue;
            const combo = K.fromAttrs(k); if (!combo) continue;
            add(combo, `${k.id || '?'}${k.hasAttribute('global') ? ' (system-wide)' : ''}${k.getAttribute('disabled') === 'true' ? ' (off)' : ''}`);
          }
          window.ZenithShell.keys.read(); for (const [name, def] of window.ZenithShell.keys.LIST) add(window.ZenithShell.keys.combos.get(name) ?? def, `Shell:${name}`);
          const shared = [...all].filter(([, w]) => w.length > 1).map(([c, w]) => `${c}: ${w.join(' | ')}`);
          const altFree = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter(l => !all.has(`Alt+Key${l}`));
          const altShiftFree = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter(l => !all.has(`Alt+Shift+Key${l}`));
          return { count: all.size, shared, altFree, altShiftFree }"""))

    if part("keyboard"):
        say("about:keyboard: by keys, and conflicts", z.js(r"""const t = gBrowser.addTab('about:keyboard', { triggeringPrincipal: sys }); gBrowser.selectedTab = t; await zth.sleep(4500);
          const actor = t.linkedBrowser.browsingContext.currentWindowGlobal.getActor('ZenithKeyboard'), ask = (q, only = false) => actor.sendQuery('query', { q, only });
          const out = {}; for (const q of ['alt+l', 'alt shift y', 'alt m', 'new tab']) out[q] = (await ask(q)).shown.slice(0, 6);
          const c = await ask('', true); out.button = c.button; out.conflicts = c.notes; return out"""))
        z.screenshot(str(OUT / "g-keyboard.png"))
        z.js("gBrowser.removeTab(gBrowser.selectedTab); return 1")

    if part("media"):
        say("the wheel (no Shift) on the media module, and in its popup", z.js(r"""await zclean(); P.clearUserPref('zenith.bar.media-pick'); P.setStringPref('zenith.bar.top', 'on'); P.setStringPref('zenith.bar.top.modules', 'spaces|title|media,clock');
          const m1 = zopen(BASE + '/music'); await zth.sleep(2000); const m2 = zopen(BASE + '/audio'); for (let i = 0; i < 20 && window.ZenithMedia.list().length < 2; i++) await zth.sleep(500);
          const m = document.querySelector('.zenith-bar[edge="top"] [mod="media"]'); const before = window.ZenithMedia.current?.tab.label; const r = m.getBoundingClientRect();
          m.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 })); await zth.sleep(900);
          const after = window.ZenithMedia.current?.tab.label;
          const { mediaCard } = await import(await window.ZenithBar.page('dash.mjs')).catch(() => ({}));
          const box = document.createElement('div'); document.documentElement.append(box); const undo = []; mediaCard?.(box, undo); await zth.sleep(300);
          box.firstElementChild?.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })); await zth.sleep(900);
          const popup = window.ZenithMedia.current?.tab.label; undo.forEach(f => f()); box.remove();
          return { hub: window.ZenithMedia.list().map(x => `${x.tab.label}:${x.state}`), before, after, 'after the popup': popup }""".replace("BASE", "'" + z.base + "'")))
