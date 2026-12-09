"""0.18.8: the 0.18.7 walkthrough (closing columns in order, Ctrl+Shift+T
back in place, Master leaves Dwindle as it was, the start page and the
mouse, Alt+M's widths, a flash between columns), Peek over the window and
at once, the media wheel both ways, about:keyboard's winners, the five bar
looks (your own spacing kept), a title that can't push modules out, pinned
extensions on the bar, split handles that snap, menus, Zen's toasts, Liquid
glass, Little Zen on Alt+Shift+N.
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


SETUP = r"""window.P = Services.prefs; window.sys = Services.scriptSecurityManager.getSystemPrincipal();
  window.zopen = (u, o = {}) => gBrowser.addTab(u, { triggeringPrincipal: sys, inBackground: true, ...o });
  window.zr = el => { if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
  window.L = window.ZenithLayouts; window.zbox = t => t.linkedBrowser?.closest('.browserSidebarContainer');
  window.zcol = (n, hue) => `data:text/html,<title>${n}</title><body style="margin:0;background:hsl(${hue},70%,45%);color:white;font:40px sans-serif">page ${n}`;
  window.zpix = async pts => { const snap = await window.browsingContext.currentWindowGlobal.drawSnapshot(null, 1, 'rgb(255,0,255)');
    const c = document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas'); c.width = snap.width; c.height = snap.height; const x = c.getContext('2d'); x.drawImage(snap, 0, 0);
    return pts.map(([px, py]) => [...x.getImageData(Math.round(px), Math.round(py), 1, 1).data.slice(0, 3)]); };
  window.zclean = async () => { L.set('dwindle'); await zth.sleep(300); while (gZenViewSplitter._data.length) gZenViewSplitter.removeGroup(0);
    for (const t of gBrowser.visibleTabs.filter(t => !t.pinned && !t.hasAttribute('zen-essential') && t !== gBrowser.selectedTab)) gBrowser.removeTab(t); await zth.sleep(500); };
  window.zcols = () => L.cols().map(c => c.map(t => t.label).join('/'));
  window.zsel = () => gBrowser.selectedTab.label;
  window.zerrs = () => Services.console.getMessageArray().map(m => m.message ?? String(m)).filter(m => /Zenith|zenith|bar\.mjs/.test(m) && !/warn/i.test(m)).slice(-6).map(m => m.slice(0, 240));
  // Opening a tab the way Ctrl+T does: opened, then selected.
  window.znew = (n, hue) => (gBrowser.selectedTab = gBrowser.addTrustedTab(zcol(n, hue)));
  return !!window.ZenithLayouts"""

with Scene(headless=True) as z:
    z.js("window.resizeTo(1366, 740); await SessionStore.promiseAllWindowsRestored; await zth.sleep(3500); return 1")
    say("setup", z.js(SETUP))

    if part("smoke"):
        say("smoke", z.js(r"""const k = document.getElementById('zen-new-little-window');
          // 0.18.7's Alt+Shift+Space moved on.
          window.ZenithKeys.CK.changeKey('zen-new-little-window', { modifiers: 'alt,shift', key: ' ' });
          P.setStringPref('zenith.internal.zen-keys-moved', P.getStringPref('zenith.internal.zen-keys-moved', '').split(',').filter(x => x && x !== 'little-188').join(','));
          await zth.sleep(300); window.ZenithKeys.settle(); await zth.sleep(300);
          const k2 = document.getElementById('zen-new-little-window');
          return { little: [k2.getAttribute('key'), k2.getAttribute('modifiers')], errors: zerrs() }"""))

    if part("close"):
        say("Ctrl+T three times, Ctrl+W three times (scroller)", z.js(r"""await zclean();
          const a = zopen(zcol('A', 0)), b = zopen(zcol('B', 60)), c = zopen(zcol('C', 120)); await zth.sleep(800);
          gBrowser.selectedTab = a; L.set('scroller'); await zth.sleep(900);
          znew('N1', 200); await zth.sleep(400); znew('N2', 240); await zth.sleep(400); znew('N3', 280); await zth.sleep(600);
          const cols = zcols(), after = [];
          for (let i = 0; i < 3; i++) { gBrowser.removeTab(gBrowser.selectedTab); await zth.sleep(500); after.push(zsel()); }
          // A link opened in the background, then gone to and closed: back to where it came from.
          gBrowser.selectedTab = b; await zth.sleep(300); const l1 = zopen(zcol('L1', 300)), l2 = zopen(zcol('L2', 330)); await zth.sleep(500);
          gBrowser.selectedTab = l1; await zth.sleep(300); gBrowser.removeTab(l1); await zth.sleep(500);
          return { cols, 'after each Ctrl+W': after, 'closing a link opened from B': zsel(), now: zcols() }"""))

    if part("restore"):
        say("Ctrl+Shift+T in the scroller", z.js(r"""await zclean();
          const t = ['A', 'B', 'C', 'D'].map((n, i) => zopen(zcol(n, i * 70))); await zth.sleep(800); gBrowser.selectedTab = t[0]; L.set('scroller'); await zth.sleep(900);
          gBrowser.selectedTab = t[2]; await zth.sleep(400); gBrowser.selectedTab = t[0]; await zth.sleep(300); gBrowser.removeTab(t[2]); await zth.sleep(700);
          const before = zcols(); SessionStore.undoCloseTab(window, 0); await zth.sleep(900);
          return { before, after: zcols(), selected: zsel() }"""))
        say("Ctrl+Shift+T in a split (dwindle)", z.js(r"""await zclean();
          const t = ['A', 'B', 'C'].map((n, i) => zopen(zcol(n, i * 90))); await zth.sleep(800); gZenViewSplitter.splitTabs(t, undefined, 0); await zth.sleep(1200);
          gBrowser.selectedTab = t[1]; await zth.sleep(300); gBrowser.removeTab(t[1]); await zth.sleep(800);
          const t0 = performance.now(); SessionStore.undoCloseTab(window, 0); let ms = null;
          for (let i = 0; i < 40; i++) { await zth.sleep(50); const d = gZenViewSplitter._data.find(d => d.tabs.includes(t[0])); if (d?.tabs.length === 3) { ms = Math.round(performance.now() - t0); break; } }
          return { 'back in the split after (ms)': ms, split: gZenViewSplitter._data.map(d => d.tabs.map(x => x.label)) }"""))

    if part("master"):
        say("Dwindle → Master → Dwindle keeps the shape", z.js(r"""await zclean();
          const t = ['A', 'B', 'C'].map((n, i) => zopen(zcol(n, i * 90))); await zth.sleep(800); gZenViewSplitter.splitTabs(t, undefined, 0); await zth.sleep(1200);
          const data = gZenViewSplitter._data.find(d => d.tabs.includes(t[0])); gBrowser.selectedTab = t[0];
          L.build(data, ['column', [t[0], ['row', [t[1], t[2]], [30, 70]]], [40, 60]]); await zth.sleep(500);
          const before = JSON.stringify(L.shape(data.layoutTree, true)); L.set('master'); await zth.sleep(700); const inMaster = JSON.stringify(L.shape(data.layoutTree, true));
          L.cycle(-1); await zth.sleep(700); const back = JSON.stringify(L.shape(data.layoutTree, true));
          L.set('master'); await zth.sleep(500); P.setStringPref('zenith.shell.master-ratio', '60'); await zth.sleep(300); L.set('dwindle'); await zth.sleep(600);
          const again = JSON.stringify(L.shape(data.layoutTree, true)); P.clearUserPref('zenith.shell.master-ratio');
          return { layout: L.of(), same: back === before, 'same after a ratio change': again === before, before, inMaster, back }"""))

    if part("widths"):
        say("Alt+M's widths", z.js(r"""await zclean(); const t = ['A', 'B'].map((n, i) => zopen(zcol(n, i * 90))); await zth.sleep(700); gBrowser.selectedTab = t[0];
          L.set('scroller'); await zth.sleep(800); const seen = [];
          for (let i = 0; i < 5; i++) { L.action(); await zth.sleep(250); seen.push(Math.round(L.share(t[0]) * 100)); }
          P.setStringPref('zenith.shell.scroller-widths', 'niri'); const niri = [];
          for (let i = 0; i < 4; i++) { L.action(); await zth.sleep(250); niri.push(Math.round(L.share(t[0]) * 100)); }
          P.clearUserPref('zenith.shell.scroller-widths'); return { 'whole view kept': seen, niri }"""))

    if part("startpage"):
        say("Alt+drag from the start page (its own process)", z.js(r"""await zclean();
          const a = zopen(zcol('A', 0)), s = zopen('about:zenith-start'); const keep = gBrowser.selectedTab; await zth.sleep(1500); gBrowser.selectedTab = a; L.set('scroller'); await zth.sleep(900);
          gBrowser.selectedTab = s; await zth.sleep(900); const remote = s.linkedBrowser.isRemoteBrowser, cw = s.linkedBrowser.contentWindow;
          const rs = zbox(s).getBoundingClientRect(), ra = zbox(a).getBoundingClientRect();
          const at = (x, y) => ({ clientX: x, clientY: y, screenX: window.mozInnerScreenX + x, screenY: window.mozInnerScreenY + y, bubbles: true, altKey: true, button: 0, buttons: 1 });
          const x0 = rs.left + 80, y0 = rs.top + 80;
          cw.document.body.dispatchEvent(new cw.MouseEvent('mousedown', { ...at(x0, y0), clientX: x0 - rs.left, clientY: y0 - rs.top, view: cw }));
          const tx = ra.left + ra.width / 2, ty = ra.bottom - 30;
          for (const [x, y] of [[x0 + 10, y0 + 10], [tx, ty - 40], [tx, ty]]) { window.dispatchEvent(new MouseEvent('mousemove', at(x, y))); await zth.sleep(120); }
          const label = document.getElementById('zenith-tile-aim')?.getAttribute('label');
          window.dispatchEvent(new MouseEvent('mouseup', { ...at(tx, ty), buttons: 0 })); await zth.sleep(700);
          return { remote, 'aim said': label, cols: zcols() }"""))

    if part("flash"):
        say("Going to a column already on screen", z.js(r"""await zclean();
          const t = ['A', 'B'].map((n, i) => zopen(zcol(n, i * 120))); await zth.sleep(700); gBrowser.selectedTab = t[0]; L.set('scroller'); await zth.sleep(1200);
          const frames = [], raf = () => new Promise(r => requestAnimationFrame(() => r()));
          const look = async () => { const ra = zbox(t[0]).getBoundingClientRect(), rb = zbox(t[1]).getBoundingClientRect();
            const [pa, pb] = await zpix([[ra.left + ra.width / 2, ra.top + ra.height / 2], [rb.left + rb.width / 2, rb.top + rb.height / 2]]);
            return `${zr(zbox(t[0]))}|${zr(zbox(t[1]))}|${pa}|${pb}|${t[0].linkedBrowser.docShellIsActive}/${t[1].linkedBrowser.docShellIsActive}`; };
          frames.push(await look()); gBrowser.selectedTab = t[1];
          for (let i = 0; i < 6; i++) { await raf(); frames.push(await look()); }
          return { frames, cs: getComputedStyle(zbox(t[1])).transitionProperty }"""))

    if part("peek"):
        say("Peek by key: over the window, at once", z.js(r"""await zclean(); await zth.sleep(300); const t0 = performance.now();
          const p = window.ZenithPeek.open('data:text/html,<body style=background:%23c33>peek'); let ms = null, host;
          for (let i = 0; i < 60; i++) { await zth.sleep(16); host = document.getElementById('zen-glance-detached'); const w = host?.querySelector('.browserContainer'); if (w && w.getBoundingClientRect().width > 300) { ms = Math.round(performance.now() - t0); break; } }
          await p; await zth.sleep(600);
          const out = { 'drawn after (ms)': ms, host: zr(host), window: [innerWidth, innerHeight], onTab: host?.hasAttribute('zenith-tab'), page: zr(host?.querySelector('.browserContainer')) };
          gZenGlanceManager.closeDetachedGlance({ skipPermitUnload: true }); await zth.sleep(700); return out"""))
        z.screenshot(str(OUT / "a-peek.png"))

    if part("media"):
        say("the wheel, down three and up three", z.js(r"""await zclean(); const base = 'BASE';
          const m = ['music', 'audio', 'video'].map(n => zopen(`${base}/${n}`)); await zth.sleep(6000);
          const H = window.ZenithMedia, now = () => H.current?.tab.label ?? null;
          for (let i = 0; i < 20 && H.list().length < 2; i++) await zth.sleep(500);
          const down = [now()], up = [];
          for (let i = 0; i < 3; i++) { H.cycle(1); await zth.sleep(250); down.push(now()); }
          for (let i = 0; i < 3; i++) { H.cycle(-1); await zth.sleep(250); up.push(now()); }
          return { sources: H.list().map(x => `${x.tab.label}:${x.state}`), down, up }""".replace("BASE", z.base)))

    if part("keyboard"):
        say("about:keyboard: who runs", z.js(r"""const tab = gBrowser.selectedTab = gBrowser.addTrustedTab('about:keyboard'); await zth.sleep(4500);
          const actor = tab.linkedBrowser.browsingContext.currentWindowGlobal.getActor('ZenithKeyboard');
          const a = await actor.sendQuery('query', { q: '', only: true }); await zth.sleep(1500); const b = await actor.sendQuery('query', { q: '', only: true });
          const c = await actor.sendQuery('query', { q: '', only: false }); gBrowser.removeTab(tab);
          return { on: b.button, off: c.button, notes: b.notes }"""))

    if part("looks"):
        say("the five looks, your spacing kept", z.js(r"""await zclean(); const S = await window.ZenithBar.ready.then(() => window.ZenithSettings);
          P.setStringPref('zenith.bar.top', 'on'); P.setStringPref('zenith.bar.top.modules', 'launcher,spaces,mode,title|clock,weather|media,downloads,extensions,memory,power');
          const B = S.Bars, out = {};
          // The old names, as a profile from 0.18.7 has them.
          P.setStringPref('zenith.bar.style', 'bare'); P.setStringPref('zenith.bar.top.style', 'minimal'); window.ZenithBar.migrate();
          out.migrated = [P.getStringPref('zenith.bar.style', ''), P.getStringPref('zenith.bar.opacity', ''), P.getStringPref('zenith.bar.top.style', '')];
          for (const e of S.EDGES) for (const k of S.BAR_KEYS) P.clearUserPref(`zenith.bar.${e}.${k}`);
          B.chooseLook('all', 'islands'); await zth.sleep(300); P.setStringPref('zenith.bar.margin', '8');
          B.chooseLook('all', 'docked'); await zth.sleep(300); out['margin 8 kept, spacing follows'] = [B.value('all', 'margin'), B.value('all', 'spacing')];
          P.setStringPref('zenith.bar.margin', '0');
          for (const look of ['islands', 'floating', 'docked', 'powerline', 'text']) {
            B.chooseLook('all', look); await zth.sleep(700); const bar = document.querySelector('.zenith-bar[edge="top"]');
            out[look] = Object.fromEntries(S.SHAPE_KEYS.map(k => [k, B.value('all', k)])); out[look].bare = bar?.hasAttribute('bare');
            window.zshot ??= []; window.zshot.push(look);
          }
          B.chooseLook('all', 'islands'); return out"""))
        for look in ["islands", "floating", "docked", "powerline", "text"]:
            z.js(f"window.ZenithSettings.Bars.chooseLook('all', '{look}'); await zth.sleep(700); return 1")
            z.screenshot(str(OUT / f"look-{look}.png"))
        z.js("window.ZenithSettings.Bars.chooseLook('all', 'islands'); return 1")

    if part("title"):
        say("a long title at the start: the middle and the end keep their room", z.js(r"""await zclean();
          P.setStringPref('zenith.bar.top', 'on'); P.setStringPref('zenith.bar.top.modules', 'launcher,spaces,mode,title|clock,weather|media,downloads,extensions,memory,power');
          const long = 'Quão punitivo esse efeito é? Board game Dunas Andantes Persistente. Avaria. Se você tiver 3 ou mais Manufaturados, descarte até ficar com 3 e descarte esta carta.';
          const t = gBrowser.selectedTab = gBrowser.addTrustedTab(`data:text/html,<title>${encodeURIComponent(long)}</title>x`); await zth.sleep(1500);
          const bar = document.querySelector('.zenith-bar[edge="top"]'), br = bar.getBoundingClientRect();
          const box = s => zr(bar.querySelector(s)); return { bar: zr(bar), title: box('[mod="title"]'), clock: box('[mod="clock"]'), power: box('[mod="power"]'),
            'all inside': [...bar.querySelectorAll('.zb-mod:not([hidden])')].every(m => { const r = m.getBoundingClientRect(); return !r.width || (r.left >= br.left - 1 && r.right <= br.right + 1); }) }"""))
        z.screenshot(str(OUT / "b-title.png"))

    if part("pins"):
        say("an extension pinned to the toolbar, on the bar", z.js(r"""const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
          const dir = PathUtils.join(PathUtils.tempDir, 'zenith-pin-' + Date.now()); await IOUtils.makeDirectory(dir);
          await IOUtils.writeUTF8(PathUtils.join(dir, 'manifest.json'), JSON.stringify({ manifest_version: 2, name: 'Pin test', version: '1.0',
            browser_specific_settings: { gecko: { id: 'pin-test@zenith' } }, browser_action: { default_title: 'Pin test', default_popup: 'p.html' } }));
          await IOUtils.writeUTF8(PathUtils.join(dir, 'p.html'), '<body style="width:200px;height:120px;background:#3a6">popup</body>');
          const addon = await AddonManager.installTemporaryAddon(new FileUtils.File(dir)); await zth.sleep(2500);
          const id = 'pin-test_zenith-browser-action'; CustomizableUI.addWidgetToArea(id, CustomizableUI.AREA_NAVBAR); await zth.sleep(1500);
          const pin = document.querySelector('.zenith-bar [mod="tray-pins"] .zb-pin');
          const out = { area: CustomizableUI.getPlacementOfWidget(id)?.area, pins: document.querySelectorAll('.zb-pin').length, pin: zr(pin), title: pin?.title };
          let shown = null; const seen = e => { if (e.target.localName === 'panel') shown = e.target; }; document.addEventListener('popupshown', seen, true);
          pin?.click(); await zth.sleep(2500); document.removeEventListener('popupshown', seen, true);
          out.panel = shown ? { id: shown.id, rect: zr(shown), state: shown.state } : null;
          shown?.hidePopup?.(); await addon.uninstall(); await zth.sleep(800); out.after = document.querySelectorAll('.zb-pin').length; return out"""))

    if part("split"):
        say("dragging a split's handle: thirds and halves", z.js(r"""await zclean();
          const t = ['A', 'B'].map((n, i) => zopen(zcol(n, i * 90))); await zth.sleep(700); gZenViewSplitter.splitTabs(t, undefined, 0); await zth.sleep(1200);
          const h = document.querySelector('.zen-split-view-splitter'), r = h.getBoundingClientRect(), panel = gBrowser.tabpanels.getBoundingClientRect();
          const data = gZenViewSplitter._data.find(d => d.tabs.includes(t[0])), sizes = () => data.layoutTree.children.map(c => Math.round(c.sizeInParent * 10) / 10);
          const x0 = r.left + r.width / 2, y = r.top + r.height / 2, to = f => panel.left + panel.width * f, step = async (x, shift) => { document.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, shiftKey: shift, bubbles: true })); await zth.sleep(120); };
          h.dispatchEvent(new MouseEvent('mousedown', { clientX: x0, clientY: y, button: 0, bubbles: true })); await zth.sleep(100);
          await step(to(0.345)); const near = sizes(), label = document.getElementById('zenith-split-size')?.textContent;
          await step(to(0.345), true); const free = sizes();
          await step(to(0.62)); const mid = sizes();
          window.dispatchEvent(new MouseEvent('mouseup', { clientX: to(0.62), clientY: y, button: 0, bubbles: true })); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); await zth.sleep(300);
          const hit = getComputedStyle(h, '::before').inset;
          return { 'near a third': near, label, 'Shift held': free, '62%': mid, 'label gone': !document.getElementById('zenith-split-size'), 'handle reach': hit }"""))

    if part("menus"):
        say("menus' defaults", z.js(r"""const M = window.ZenithMenus; return Object.fromEntries(['context-ask-chat', 'context-inspect-a11y', 'context-openlinkprivate', 'context-viewsource', 'context-copylink']
          .map(id => [id, M.place(id, (M.MENUS.contentAreaContextMenu ?? []).includes(id))]))"""))

    if part("toast"):
        say("Zen's toast with the sidebar on the right", z.js(r"""document.documentElement.setAttribute('zen-right-side', 'true'); gZenUIManager.showToast('zen-copy-current-url-confirmation'); await zth.sleep(700);
          const c = document.getElementById('zen-toast-container'), t = c?.querySelector('.zen-toast'); const out = { container: zr(c), toast: zr(t), window: innerWidth };
          document.documentElement.removeAttribute('zen-right-side'); return out"""))

    if part("glass"):
        say("Liquid glass: nothing on hover, a soft press", z.js(r"""P.setStringPref('zenith.core.glass-edge', 'liquid'); await zth.sleep(600);
          const m = document.querySelector('.zenith-bar .zb-mod:not([hidden])'), r = m.getBoundingClientRect(), at = { clientX: r.left + 5, clientY: r.top + 5, bubbles: true };
          m.dispatchEvent(new PointerEvent('pointermove', at)); await zth.sleep(250); const hover = [m.getAttribute('zenith-press'), m.style.getPropertyValue('--zth-press'), getComputedStyle(m).transform];
          m.dispatchEvent(new PointerEvent('pointerdown', at)); await zth.sleep(150); const press = [m.style.getPropertyValue('--zth-press'), getComputedStyle(m).transform];
          window.dispatchEvent(new PointerEvent('pointerup', at)); await zth.sleep(600);
          const rim = getComputedStyle(document.querySelector('.zenith-bar')).boxShadow; P.clearUserPref('zenith.core.glass-edge');
          return { hover, press, rim: rim.slice(0, 160) }"""))

    say("errors", z.js("return zerrs()"))
