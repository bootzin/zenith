// ==UserScript==
// @name           Zenith Plus
// @description    Zenith Plus: real load and download progress, the sidebar minimap, zoom pills, page colours, the matching sidebar colour and more.
// @include        main
// @version        0.18.8
// ==/UserScript==
// SPDX-License-Identifier: GPL-3.0-or-later

// (Built by tools/build_plus.py from plus/src/zenith-plus/: edit the parts there.)
// Loaded into every browser window by the script loader (fx-autoconfig, or
// Sine's, which is built on it). Zenith Plus's own stylesheet (plus/chrome.css,
// installed as the "Zenith Plus" mod) decides what is shown and how; this
// script feeds it live data through attributes and CSS variables, and adds
// a few small elements:
//   #zenith-load-edge       inside the loading tab's panel
//   #zenith-insecure-hint   hover strip for the not-secure edge
//   #zenith-download-edge   at the bottom of the page area
//   #zenith-minimap         at the window edge, for the hidden sidebar
//   .zenith-zoom-pill       in any pane whose zoom isn't 100%
// and gives Zenith's glass the workspace colour Zen paints (--zth-paint).
// Settings live in Settings > Zen Mods > Zenith Plus. Zenith's six CSS mods
// work without any of this. Peek has its own script, zenith-peek.uc.mjs.

const ZENITH_VERSION = "0.18.8"; // (tools/bump_version.py keeps it)
window.ZenithVersion = ZENITH_VERSION; // about:zenith-fetch, the rice file
const HTML_NS = "http://www.w3.org/1999/xhtml";
const root = document.documentElement;

// A space's tabs as its sidebar shows them, by Zen's own rule: its own tabs,
// and the essentials, each space only its container's when Zen keeps them
// apart (Zen › Separate essentials, by default). The bar, the Dash, the
// switcher and the tab manager ask this.
window.ZenithSpaceTabs = {
  shows(tab, uuid = window.gZenWorkspaces?.activeWorkspace) {
    const W = window.gZenWorkspaces;
    if (!W || !uuid) return true;
    if (tab.hasAttribute("zen-essential")) {
      if (!W.containerSpecificEssentials) return true;
      const spaces = W.getWorkspaces?.() ?? [];
      const container = spaces.find(s => s.uuid === uuid)?.containerTabId || 0;
      const own = parseInt(tab.getAttribute("usercontextid") || "0", 10) || 0;
      return container ? own === container : !own || !spaces.some(s => s.containerTabId === own);
    }
    const id = tab.getAttribute("zen-workspace-id");
    return !id || id === uuid;
  },

  // Where a tab shows: its space, or for an essential the first space of its
  // container (Zen's choice when you go to it); null when it shows here.
  home(tab) {
    const W = window.gZenWorkspaces;
    if (!W || this.shows(tab)) return null;
    return (W.getWorkspaces?.() ?? []).find(s => this.shows(tab, s.uuid)) ?? null;
  },

  // This space's tabs in the sidebar's order: essentials, pinned (folders'
  // too), then the rest.
  tabs(uuid) {
    const W = window.gZenWorkspaces;
    const rank = t => (t.hasAttribute("zen-essential") ? 0 : t.pinned ? 1 : 2);
    return [...new Set(W?.allStoredTabs ?? gBrowser.tabs)]
      .filter(t => t.isConnected && !t.closing && !t.hasAttribute("zen-empty-tab") && !t.hasAttribute("zen-glance-tab") && this.shows(t, uuid))
      .sort((a, b) => rank(a) - rank(b) || a._tPos - b._tPos);
  },

  // Go to a tab, in whatever space it shows (an essential of another
  // container: that container's space, as Zen does).
  go(tab) {
    const W = window.gZenWorkspaces;
    if (W?.switchTabIfNeeded && !this.shows(tab)) return W.switchTabIfNeeded(tab);
    gBrowser.selectedTab = tab;
    return Promise.resolve();
  },
};
root.setAttribute("zenith-script", "1");

const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");

function el(tag, attrs = {}) {
  const node = document.createElementNS(HTML_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

// Run each feature on its own, so one failure can't take the others down.
// Start once per window, even if two copies of Zenith are installed for a
// moment (say the old seven Sine mods and the new one, while moving over).
const FIRST = !window.zenithPlusStarted;
window.zenithPlusStarted = true;

// Zen's Little Zen (1.25): a small window for a quick link, with no sidebar
// or spaces. Only what's about the page starts there (its loading line,
// zoom, dark pages, cookies, link hints, notices); no bars, layouts, Shell
// keys, wallpaper or anything that moves tabs between spaces.
const LITTLE = document.documentElement.hasAttribute("zen-little-window");
const LITTLE_PARTS = new Set(["settings", "motion bridge", "window state", "link hints", "load edge", "not-secure hint", "page accent", "zoom pills",
  "scroll feel", "palettes", "site appearance", "cookies", "notices on top"]);

// Fast start (zenith.plus.fast-start): parts not needed for the first
// picture wait until the page you're on has loaded (2.5 seconds at most),
// then start one at a time while the browser is idle, so the page comes
// first. Anything that needs one of them sooner calls zenithLater.now().
const Later = (window.zenithLater ??= (() => {
  const queue = [];
  let open = false;
  const fast = Services.prefs.getBoolPref("zenith.plus.fast-start", false);
  const step = () => {
    const job = queue.shift();
    if (job) job();
    if (queue.length) window.requestIdleCallback(step, { timeout: 300 });
  };
  const later = {
    fast,
    add(job) {
      if (!fast || open) return job();
      queue.push(job);
    },
    // Start what's waiting, a part per idle moment.
    open() {
      if (open) return;
      open = true;
      later.openedAt ??= performance.now();
      window.requestIdleCallback(step, { timeout: 300 });
    },
    // Start everything now (a feature was asked for before its turn).
    now() {
      open = true;
      later.openedAt ??= performance.now();
      while (queue.length) queue.shift()();
    },
  };
  if (fast) {
    setTimeout(() => later.open(), 2500);
    const waitForPage = async () => {
      await window.delayedStartupPromise;
      for (let i = 0; i < 25 && gBrowser.selectedBrowser?.webProgress?.isLoadingDocument; i++) {
        await new Promise(r => setTimeout(r, 100));
      }
      later.open();
    };
    waitForPage();
  }
  return later;
})());

function start(name, fn, now = false) {
  if (!FIRST || (LITTLE && !LITTLE_PARTS.has(name))) return;
  if (!now) return Later.add(() => start(name, fn, true));
  const t0 = performance.now();
  try {
    fn();
  } catch (e) {
    console.error(`[Zenith] ${name} failed to start`, e);
  }
  // How long each part took to start, for tools/bench_startup.py.
  (window.zenithStartup ??= []).push({ script: "plus", name, at: Math.round(t0), ms: +(performance.now() - t0).toFixed(1) });
}

// Firefox's session start (where it lives moved between Firefox versions).
function sessionStartup() {
  if (window.SessionStartup) return window.SessionStartup;
  for (const url of ["moz-src:///browser/components/sessionstore/SessionStartup.sys.mjs", "resource:///modules/sessionstore/SessionStartup.sys.mjs"]) {
    try {
      return ChromeUtils.importESModule(url).SessionStartup;
    } catch {}
  }
  return null;
}

function PrivateBrowsingUtilsOf(win) {
  return ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs").PrivateBrowsingUtils.isWindowPrivate(win);
}

function onUnload(fn) {
  window.addEventListener("unload", fn, { once: true });
}

/* --- Load edge: real page-load progress ---------------------------------- */

const LoadEdge = {
  state: new WeakMap(), // browser -> { value, loading }
  edges: new WeakMap(), // browser -> its edge, at the top of its tile
  creep: null,

  init() {
    this.listener = {
      onStateChange: (browser, webProgress, request, flags) => {
        if (!webProgress.isTopLevel || !(flags & Ci.nsIWebProgressListener.STATE_IS_NETWORK)) {
          return;
        }
        if (flags & Ci.nsIWebProgressListener.STATE_START) {
          this.state.set(browser, { value: 0.06, loading: true });
          this.creeping(true);
        } else if (flags & Ci.nsIWebProgressListener.STATE_STOP) {
          this.state.set(browser, { value: 1, loading: false });
        }
        if (this.shown(browser)) this.render(browser);
      },
      onProgressChange: (browser, webProgress, request, curSelf, maxSelf, curTotal, maxTotal) => {
        const s = this.state.get(browser);
        if (!s?.loading || maxTotal <= 0) return;
        s.value = Math.max(s.value, 0.1 + 0.85 * Math.min(1, curTotal / maxTotal));
        if (this.shown(browser)) this.render(browser);
      },
    };
    gBrowser.addTabsProgressListener(this.listener);
    const onSelect = () => {
      for (const b of this.visible()) this.render(b, true);
      this.creeping(true);
    };
    gBrowser.tabContainer.addEventListener("TabSelect", onSelect);
    onUnload(() => {
      gBrowser.removeTabsProgressListener(this.listener);
      clearInterval(this.creep);
      gBrowser.tabContainer.removeEventListener("TabSelect", onSelect);
    });
  },

  // The browsers on screen: the tab you're on, and the other tiles of its
  // split view (each has its own edge, along its own top).
  visible() {
    const tab = gBrowser.selectedTab, data = window.gZenViewSplitter?._data?.find(d => d.tabs.includes(tab));
    return (data ? data.tabs : [tab]).map(t => t.linkedBrowser).filter(Boolean);
  },

  shown(browser) {
    return browser === gBrowser.selectedBrowser || this.visible().includes(browser);
  },

  // Pages rarely report their total size, so progress also creeps towards
  // 90% on its own while a page on screen loads (the timer stops when none is).
  creeping(on) {
    if (!on || this.creep) return;
    this.creep = setInterval(() => {
      let any = false;
      for (const b of this.visible()) {
        const s = this.state.get(b);
        if (!s?.loading) continue;
        any = true;
        s.value += (0.9 - s.value) * 0.05;
        this.render(b);
      }
      if (!any) {
        clearInterval(this.creep);
        this.creep = null;
      }
    }, 250);
  },

  render(browser = gBrowser.selectedBrowser, jump = false) {
    const tab = gBrowser.getTabForBrowser(browser);
    const panel = tab && document.getElementById(tab.linkedPanel);
    if (!panel) return;
    let edge = this.edges.get(browser);
    if (!edge) {
      edge = el("div", { class: "zenith-load-edge", state: "idle" });
      this.edges.set(browser, edge);
      if (browser === gBrowser.selectedBrowser) edge.id = "zenith-load-edge"; // (the first one: for tools/checks)
    }
    if (edge.parentNode !== panel) {
      panel.prepend(edge);
      jump = true;
    }
    const s = this.state.get(browser) ?? { value: 0, loading: browser.webProgress?.isLoadingDocument };
    edge.toggleAttribute("jump", jump);
    edge.style.setProperty("--zth-load-progress", s.value.toFixed(3));
    const next = s.loading ? "loading" : s.value >= 1 ? "done" : "idle";
    edge.setAttribute("state", next);
    if (next === "done") {
      clearTimeout(edge.doneTimer);
      edge.doneTimer = setTimeout(() => {
        if (this.state.get(browser)?.loading === false) {
          this.state.set(browser, { value: 0, loading: false });
          edge.setAttribute("state", "idle");
        }
      }, 500);
    }
  },
};

/* --- Not-secure hint: a hover strip along the amber edge ------------------
   The amber edge itself is CSS; this only adds a thin strip at the top of
   the current tab's pane so hovering the edge can show a label. The CSS
   shows the strip only while the edge is on. */

const InsecureHint = {
  init() {
    this.hint = el("div", { id: "zenith-insecure-hint" });
    const place = () => {
      const panel = document.getElementById(gBrowser.selectedTab.linkedPanel);
      if (panel && this.hint.parentNode !== panel) panel.append(this.hint);
    };
    gBrowser.tabContainer.addEventListener("TabSelect", place);
    onUnload(() => gBrowser.tabContainer.removeEventListener("TabSelect", place));
    place();
  },
};

/* --- Window paint: the space's colours, for Zenith's glass ----------------
   Zen paints a space's colours as a gradient, at the space's opacity. Core's
   glass is one colour (--zth-paint) mixed into a neutral base at a share
   (--zth-paint-share). Plus copies them from what Zen paints:
     Space colour  "Its gradient" (default): the window around the page shows
                   Zen's own gradient, each colour mixed into the base
                   (--zth-desk-paint), and panels take its most vivid colour;
                   "One tint": all of them averaged into one (0.11.0's look)
     Strength      "Zen's own": the space's opacity; "Medium" (default) and
                   "Strong": at least 45% or 70%, so a space's colours read
                   even at a low opacity. Zen's default (no colours) is left
                   as Zen sets it. */
const WindowPaint = {
  MODE: "zenith.plus.space-colour", // "" gradient · tint
  STRENGTH: "zenith.plus.colour-strength", // "" medium · zen · strong
  RGBA: /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/g,

  colours(value) {
    const found = [...value.matchAll(this.RGBA)];
    return found.map(m => {
      let a = m[4] === undefined ? 1 : parseFloat(m[4]);
      if (m[4]?.endsWith("%")) a /= 100;
      return [+m[1], +m[2], +m[3], a];
    });
  },

  init() {
    const bg = document.getElementById("zen-browser-background");
    if (!bg) return;
    this.bg = bg;
    const copy = () => this.copy();
    const mo = new MutationObserver(copy);
    mo.observe(bg, { attributes: true, attributeFilter: ["style"] });
    for (const p of [this.MODE, this.STRENGTH]) Services.prefs.addObserver(p, copy);
    onUnload(() => {
      mo.disconnect();
      for (const p of [this.MODE, this.STRENGTH]) Services.prefs.removeObserver(p, copy);
    });
    copy();
  },

  share(alpha) {
    if (root.hasAttribute("zen-default-theme")) return alpha;
    const floor = { zen: 0, strong: 0.7 }[Services.prefs.getStringPref(this.STRENGTH, "")] ?? 0.45;
    return Math.min(1, Math.max(alpha, floor));
  },

  copy() {
    const value = this.bg.style.getPropertyValue("--zen-main-browser-background");
    const colours = this.colours(value);
    if (!colours.length) {
      for (const v of ["--zth-paint", "--zth-paint-share", "--zth-desk-paint"]) root.style.removeProperty(v);
      return;
    }
    const gradient = Services.prefs.getStringPref(this.MODE, "") !== "tint";
    const avg = i => colours.reduce((n, c) => n + c[i], 0) / colours.length;
    const chroma = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b);
    const paint = gradient ? colours.reduce((a, c) => (chroma(c) > chroma(a) ? c : a)) : [0, 1, 2].map(i => Math.round(avg(i)));
    const share = Math.round(this.share(avg(3)) * 100);
    root.style.setProperty("--zth-paint", `rgb(${paint.slice(0, 3).map(Math.round).join(" ")})`);
    root.style.setProperty("--zth-paint-share", `${share}%`);
    if (gradient && colours.length > 1) {
      // Zen's own gradient, each colour in the glass's recipe, over the
      // glass colour (for its transparent parts).
      const mixed = value.replace(this.RGBA, (m, r, g, b) =>
        `color-mix(in srgb, color-mix(in srgb, rgb(${r} ${g} ${b}) ${share}%, var(--zth-mica)) calc(var(--zth-desk-alpha) * 100%), transparent)`);
      root.style.setProperty("--zth-desk-paint",
        `${mixed}, color-mix(in srgb, var(--zth-glass-color) calc(var(--zth-desk-alpha) * 100%), transparent)`);
    } else {
      root.style.removeProperty("--zth-desk-paint");
    }
  },
};

/* --- Ctrl hold: numbered tabs on demand -----------------------------------
   With Zenith Tabs > Numbered tabs on "While holding Ctrl", holding Ctrl on
   its own for a moment sets [zenith-ctrl-held] (the CSS shows the numbers)
   and opens the compact sidebar, so Ctrl+number can be aimed. Any other key
   (except a digit), a click or a scroll means Ctrl is part of a shortcut,
   so nothing shows; releasing Ctrl or leaving the window hides it again.
   On macOS tabs are Cmd+1-9, so there it's Cmd that's held. */

const CtrlHold = {
  DELAY: 280,
  PREF: "zenith.tabs.numbers",
  KEY: Services.appinfo.OS === "Darwin" ? "Meta" : "Control",

  init() {
    let timer = null;
    let shown = false;
    const show = on => {
      shown = on;
      root.toggleAttribute("zenith-ctrl-held", on);
      if (!gZenCompactModeManager?.preference) return;
      // Zen's own "flash" keeps the compact sidebar out; 0ms ends it.
      gZenCompactModeManager.flashElement(gNavToolbox, on ? 60000 : 0, "zenith-ctrl-hold");
    };
    const stop = () => {
      clearTimeout(timer);
      timer = null;
      if (shown) show(false);
    };
    const onDown = e => {
      if (e.key === this.KEY) {
        const other = this.KEY === "Meta" ? e.ctrlKey : e.metaKey;
        if (e.repeat || e.altKey || e.shiftKey || other) return;
        if (Services.prefs.getStringPref(this.PREF, "") !== "ctrl") return;
        clearTimeout(timer);
        timer = setTimeout(() => show(true), this.DELAY);
      } else if (!(shown && /^[1-9]$/.test(e.key))) {
        stop();
      }
    };
    const onUp = e => {
      if (e.key === this.KEY) stop();
    };
    const listeners = [["keydown", onDown], ["keyup", onUp], ["mousedown", stop], ["wheel", stop], ["blur", stop]];
    for (const [type, fn] of listeners) window.addEventListener(type, fn, true);
    onUnload(() => {
      for (const [type, fn] of listeners) window.removeEventListener(type, fn, true);
    });
  },
};

/* --- Download edge: real download progress -------------------------------- */

const DownloadEdge = {
  async init() {
    this.edge = el("div", { id: "zenith-download-edge" });
    document.getElementById("zen-tabbox-wrapper")?.append(this.edge);
    this.list = await Downloads.getList(Downloads.ALL);
    this.view = {
      onDownloadAdded: d => this.update(d),
      onDownloadChanged: d => this.update(d),
      onDownloadRemoved: () => this.update(),
    };
    await this.list.addView(this.view);
    onUnload(() => this.list.removeView(this.view));
  },

  async update(changed) {
    const all = await this.list.getAll();
    const running = all.filter(d => !d.stopped);
    if (changed?.succeeded && !this.flashed?.has(changed)) {
      (this.flashed ??= new WeakSet()).add(changed);
      root.setAttribute("zenith-download-done", "true");
      clearTimeout(this.doneTimer);
      this.doneTimer = setTimeout(() => root.removeAttribute("zenith-download-done"), 1600);
    }
    if (!running.length) {
      root.removeAttribute("zenith-downloading");
      return;
    }
    const sized = running.filter(d => d.hasProgress && d.totalBytes > 0);
    const total = sized.reduce((n, d) => n + d.totalBytes, 0);
    const done = sized.reduce((n, d) => n + d.currentBytes, 0);
    root.setAttribute("zenith-downloading", sized.length ? "sized" : "unsized");
    this.edge.style.setProperty("--zth-download-progress", total ? (done / total).toFixed(3) : "0");
    this.edge.setAttribute("count", String(running.length));
  },
};

/* --- Minimap: ticks for tabs that need you, while the sidebar is hidden --- */

const Minimap = {
  init() {
    window.ZenithMinimap = this; // for tools/checks
    this.strip = el("div", { id: "zenith-minimap" });
    document.getElementById("zen-tabbox-wrapper")?.append(this.strip);
    const schedule = () => {
      if (!this.pending) {
        this.pending = true;
        requestAnimationFrame(() => {
          this.pending = false;
          this.draw();
        });
      }
    };
    // The minimap shows only in compact mode while the sidebar is away
    // (the CSS decides): otherwise nothing is measured, and only the tab
    // changes it shows (sound, sharing, loading, attention) count.
    const seen = () => Services.prefs.getBoolPref("zenith.plus.minimap", true) && !document.hidden &&
      root.getAttribute("zen-compact-mode") === "true" && !root.hasAttribute("zenith-sidebar-out");
    const maybe = () => seen() && schedule();
    const SHOWN = new Set(["sharing", "attention", "soundplaying", "muted", "busy"]);
    const changed = e => (e.detail?.changed ?? []).some(a => SHOWN.has(a)) && maybe();
    const tabs = gBrowser.tabContainer;
    const events = ["TabSelect", "TabOpen", "TabClose", "TabMove", "TabPinned", "TabUnpinned"];
    events.forEach(e => tabs.addEventListener(e, maybe));
    tabs.addEventListener("TabAttrModified", changed);
    tabs.addEventListener("scroll", maybe, true);
    window.addEventListener("resize", maybe);
    window.addEventListener("ZenWorkspacesUIUpdate", maybe);
    // On screen again: draw.
    const shown = new MutationObserver(maybe);
    shown.observe(root, { attributeFilter: ["zen-compact-mode", "zenith-sidebar-out"] });
    // Catches folder collapses and anything else that moves tabs, while
    // it's on screen.
    this.interval = setInterval(maybe, 1500);
    onUnload(() => {
      events.forEach(e => tabs.removeEventListener(e, maybe));
      tabs.removeEventListener("TabAttrModified", changed);
      tabs.removeEventListener("scroll", maybe, true);
      window.removeEventListener("resize", maybe);
      window.removeEventListener("ZenWorkspacesUIUpdate", maybe);
      shown.disconnect();
      clearInterval(this.interval);
    });
    maybe();
  },

  // As the tabs show it: no attention dots, no attention ticks; a title
  // that changed counts only if it gets a dot (Sidebar and tabs › Attention dots).
  attentionOn() {
    const P = Services.prefs, v = P.getStringPref("zenith.tabs.attention", "");
    return v ? v === "on" : (P.getStringPref("zenith.tabs.preset", "") || "informative") !== "plain";
  },

  kind(tab) {
    if (tab.hasAttribute("sharing")) return "sharing";
    if (this.attentionOn() && tab.hasAttribute("attention")) return "attention";
    if (tab.hasAttribute("soundplaying") && !tab.hasAttribute("muted")) return "playing";
    if (tab.hasAttribute("busy")) return "loading";
    return null;
  },

  draw() {
    const box = this.strip.getBoundingClientRect();
    // Not on screen (the sidebar is shown, or the minimap is off): nothing
    // to measure.
    if (!box.height || document.hidden) return;
    const list = document.querySelector("zen-workspace[active] .workspace-arrowscrollbox") ?? gBrowser.tabContainer;
    const view = list.getBoundingClientRect();
    const ticks = [];
    for (const tab of gBrowser.tabs) {
      const kind = this.kind(tab);
      if (!kind || tab.hasAttribute("zen-glance-tab")) continue;
      // Only the current space (and Essentials) is on screen.
      if (!tab.hasAttribute("zen-essential") && !tab.closest("zen-workspace")?.hasAttribute("active")) continue;
      const r = tab.getBoundingClientRect();
      if (!r.height) continue; // inside a collapsed folder
      let y = r.top + r.height / 2;
      let clamp = "";
      if (y < view.top) [y, clamp] = [view.top + 4, "above"];
      else if (y > view.bottom) [y, clamp] = [view.bottom - 4, "below"];
      ticks.push({ kind, y: y - box.top, h: tab.hasAttribute("zen-essential") ? 6 : Math.max(8, r.height - 12), clamp });
    }
    this.strip.replaceChildren(
      ...ticks.map(t => {
        const tick = el("div", { class: "zenith-tick", kind: t.kind });
        if (t.clamp) tick.setAttribute("clamp", t.clamp);
        tick.style.setProperty("--y", `${Math.round(t.y)}px`);
        tick.style.setProperty("--h", `${Math.round(t.h)}px`);
        return tick;
      })
    );
    this.strip.toggleAttribute("empty", !ticks.length);
  },
};

/* --- Page accent: selection (and optional scrollbars) inside web pages -----
   Web pages can't see the workspace colour, so the script registers a small
   stylesheet with the current accent and refreshes it when it changes.
   It must be an AUTHOR sheet: Firefox ignores ::selection in user and agent
   sheets (measured: selection stayed at the default blue with a USER_SHEET,
   and took the accent with an AUTHOR_SHEET). Rules use low specificity, so
   sites that style their own selection or scrollbars keep their look. */

const PageAccent = {
  sss: Cc["@mozilla.org/content/style-sheet-service;1"].getService(Ci.nsIStyleSheetService),
  prefs: ["zenith.page.selection", "zenith.page.thin-scrollbars", "zenith.core.accent"],

  init() {
    this.probe = el("div", { hidden: "true" });
    this.probe.style.color = "var(--zth-accent)";
    document.body.append(this.probe);
    const refresh = () => this.refreshSoon();
    this.prefs.forEach(p => Services.prefs.addObserver(p, refresh));
    window.addEventListener("activate", refresh);
    window.addEventListener("ZenWorkspacesUIUpdate", refresh);
    const mo = new MutationObserver(refresh);
    mo.observe(root, { attributes: true, attributeFilter: ["style"] });
    onUnload(() => {
      this.prefs.forEach(p => Services.prefs.removeObserver(p, refresh));
      mo.disconnect();
    });
    // Reading the accent makes the window work out its styles, and a new
    // sheet for every page restyles them all: wait until the browser is idle
    // (pages keep their own selection colour until then).
    window.requestIdleCallback(() => this.refresh(), { timeout: 2000 });
  },

  refreshSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), 150);
  },

  refresh() {
    // Only the focused window decides the colour for all pages.
    if (Services.wm.getMostRecentWindow("navigator:browser") !== window) return;
    const accent = getComputedStyle(this.probe).color;
    const rules = [];
    if (Services.prefs.getBoolPref("zenith.page.selection", true)) {
      // A tint of the accent; the text keeps its own colour.
      rules.push(`::selection { background-color: color-mix(in srgb, ${accent} 55%, transparent); }`);
    }
    if (Services.prefs.getBoolPref("zenith.page.thin-scrollbars", false)) {
      rules.push(`:where(:root) { scrollbar-width: thin; scrollbar-color: color-mix(in srgb, ${accent} 70%, transparent) transparent; }`);
    }
    const spec = rules.length ? "data:text/css;charset=utf-8," + encodeURIComponent(rules.join("\n")) : "";
    // Every window runs its own copy of this script, so the registered sheet
    // is remembered in a hidden pref that all windows share.
    const old = Services.prefs.getStringPref(this.SHEET_PREF, "");
    const { AUTHOR_SHEET, USER_SHEET } = this.sss;
    if (old && old !== spec) {
      const oldURI = Services.io.newURI(old);
      // USER_SHEET: what versions before round 4 registered.
      for (const type of [AUTHOR_SHEET, USER_SHEET]) {
        if (this.sss.sheetRegistered(oldURI, type)) this.sss.unregisterSheet(oldURI, type);
      }
    }
    // After a restart the pref survives but the sheet doesn't, so check.
    if (spec) {
      const uri = Services.io.newURI(spec);
      if (this.sss.sheetRegistered(uri, USER_SHEET)) this.sss.unregisterSheet(uri, USER_SHEET);
      if (!this.sss.sheetRegistered(uri, AUTHOR_SHEET)) this.sss.loadAndRegisterSheet(uri, AUTHOR_SHEET);
    }
    Services.prefs.setStringPref(this.SHEET_PREF, spec);
  },

  SHEET_PREF: "zenith.internal.page-sheet",
};

/* --- Zoom pills: one per pane whose zoom isn't 100% ------------------------
   When you zoom (Zenith › Small touches): a pill on the zoomed pane (it
   stays while the pane isn't at 100%; a click resets it), Zen's toast with
   the new zoom (Zen 1.24.3), both or neither. The setting is on the root
   for the CSS ([zenith-zoom-shows]); Zen's zoom toast is let through only
   when it's wanted. */

const ZoomPills = {
  PREF: "zenith.plus.zoom-shows", // pill · toast · both · neither

  shows() {
    const v = Services.prefs.getStringPref(this.PREF, "");
    return ["pill", "toast", "both", "neither"].includes(v) ? v : "pill";
  },

  init() {
    // (0.18.3's "Zoom pill" switch: off was no pill, which is Zen's toast now.)
    if (Services.prefs.prefHasUserValue("zenith.plus.zoom-pill")) {
      if (!Services.prefs.getBoolPref("zenith.plus.zoom-pill", true) && !Services.prefs.prefHasUserValue(this.PREF)) Services.prefs.setStringPref(this.PREF, "toast");
      Services.prefs.clearUserPref("zenith.plus.zoom-pill");
    }
    const mark = () => root.setAttribute("zenith-zoom-shows", this.shows());
    mark();
    Services.prefs.addObserver(this.PREF, mark);
    onUnload(() => Services.prefs.removeObserver(this.PREF, mark));
    const UI = window.gZenUIManager;
    if (UI?.showToast && !UI.zenithShowToast) {
      const orig = (UI.zenithShowToast = UI.showToast);
      UI.showToast = function (id, ...rest) {
        if (id === "zen-zoom-changed-toast" && !["toast", "both"].includes(ZoomPills.shows())) return;
        return orig.call(this, id, ...rest);
      };
      onUnload(() => {
        UI.showToast = orig;
        delete UI.zenithShowToast;
      });
    }
    const update = () => requestAnimationFrame(() => this.update());
    ["FullZoomChange", "TextZoomChange"].forEach(e => window.addEventListener(e, update, true));
    gBrowser.tabContainer.addEventListener("TabSelect", update);
    window.addEventListener("ZenViewSplitter:SplitViewActivated", update);
    window.addEventListener("ZenViewSplitter:SplitViewDeactivated", update);
    this.listener = { onLocationChange: () => setTimeout(update, 300) };
    gBrowser.addTabsProgressListener(this.listener);
    onUnload(() => gBrowser.removeTabsProgressListener(this.listener));
    update();
  },

  update() {
    const panes = document.querySelectorAll("#tabbrowser-tabpanels > .browserSidebarContainer");
    for (const pane of panes) {
      const browser = pane.querySelector("browser[type='content']");
      const container = pane.querySelector(".browserContainer");
      let pill = container?.querySelector(":scope > .zenith-zoom-pill");
      const visible = pane.classList.contains("deck-selected") || pane.getAttribute("zen-split") === "true";
      const zoom = browser && visible ? Math.round(ZoomManager.getZoomForBrowser(browser) * 100) : 100;
      if (zoom === 100 || !container) {
        pill?.remove();
        continue;
      }
      if (!pill) {
        pill = el("button", { class: "zenith-zoom-pill", title: "Reset zoom" });
        pill.addEventListener("click", () => {
          FullZoom.reset(browser);
          setTimeout(() => this.update(), 50);
        });
        container.append(pill);
      }
      pill.textContent = `${zoom}%`;
    }
  },
};

/* --- Motion bridge: let Zen animate when Windows animation effects are off -
   Windows "Animation effects" off makes Firefox report reduced motion, so
   Zen skips many of its own animations. With "Let Zen animate too" on (the
   default), this tells Zen alone that motion is fine, through Firefox's
   ui.prefersReducedMotion setting. Windows itself is never changed, and
   turning it off (or Zenith Motion's "Follow Windows") hands control back. */

const MotionBridge = {
  PREFS: ["zenith.plus.animate-zen", "zenith.motion.space-switch", "zenith.motion.preset"],
  OWN: "zenith.internal.motion-override",
  SYSTEM: "ui.prefersReducedMotion",

  init() {
    const apply = () => this.apply();
    this.PREFS.forEach(p => Services.prefs.addObserver(p, apply));
    onUnload(() => this.PREFS.forEach(p => Services.prefs.removeObserver(p, apply)));
    this.apply();
  },

  // Zen's slide between spaces (250 ms): as Motion's preset has it (Quick:
  // 120 ms, Smooth: Zen's, Off: none), or as Motion › Switching spaces says.
  spaces() {
    const P = Services.prefs, own = P.getStringPref("zenith.motion.space-switch", ""), preset = P.getStringPref("zenith.motion.preset", "") || "quick";
    const how = (own !== "preset" && own) || { quick: "quick", smooth: "zen", off: "instant" }[preset] || "quick";
    Bridge.apply("space-switch", { "zen.workspaces.switch-animation-duration": how === "zen" ? null : how === "instant" ? 0 : 120 });
  },

  apply() {
    this.spaces();
    // This makes Firefox report "no reduced motion" everywhere, so while it's
    // on, Zenith Motion's "Follow Windows" has nothing to follow (the
    // settings page greys it out).
    const animate = Services.prefs.getBoolPref("zenith.plus.animate-zen", true);
    if (animate) {
      if (Services.prefs.getIntPref(this.SYSTEM, -1) !== 0) Services.prefs.setIntPref(this.SYSTEM, 0);
      Services.prefs.setBoolPref(this.OWN, true);
    } else if (Services.prefs.getBoolPref(this.OWN, false)) {
      // Only undo what Zenith itself set.
      Services.prefs.clearUserPref(this.SYSTEM);
      Services.prefs.setBoolPref(this.OWN, false);
    }
  },
};

/* --- Glass light: liquid glass lights up under the pointer -----------------
   With Glass edge on Liquid, a tab, an essential, the media card, the Peek
   prompt, a notice, a bar module or a popup row lights up softly from where
   you press it (Apple's Liquid Glass); nothing on hover, so moving across
   a row of buttons changes nothing. It rises quickly and fades after you
   let go. Zenith Core draws it from --zth-press (0 to 1); this
   sets it each frame, because a mod stylesheet can't register the property
   that a CSS animation of it would need. */
const GlassLight = {
  // [what the pointer is over, the part that's painted (null: itself)]
  SURFACES: [[".tabbrowser-tab", ".tab-background"], [".zen-media-card", null], ["#zenith-peek-box", null],
             [".zenith-toast", null], ["#zenith-live .zp-card", null], ["#zenith-live .zp-chip", null],
             ["#zenith-rice .zr-card", null], ["#zenith-rice .zr-opt", null], ["#zenith-rice button", null],
             // (Every glass control: the bars' tabs and modules, popups' rows
             // and buttons, the address bar's results, menus; then the
             // surfaces themselves, a soft light where the pointer is.)
             [".zenith-bar .zb-task", null], [".zenith-bar .zb-mod", null], [".zs-pop :is(button, [role='option'], li)", null],
             [".urlbarView-row", null], ["menupopup menuitem", null], ["#zenith-routing-box button", null],
             ["#zenith-rice .zr-panel", null], [".zs-pop", null], [".zenith-bar", null], ["#zenith-routing-box", null]],
  HOVER: 0, // hover strength (none, as Apple's); a press is 1
  RISE: 90,    // ms from nothing to full
  FADE: 320,   // ms from full to nothing
  HOLD: 140,   // ms a press stays full at least, for a quick click

  init() {
    this.lights = new Map(); // glass -> { level, x, y }
    const watch = () => (this.on = Services.prefs.getStringPref("zenith.core.glass-edge", "") === "liquid");
    watch();
    Services.prefs.addObserver("zenith.core.glass-edge", watch);
    const handlers = {
      pointermove: e => this.move(e),
      pointerdown: e => this.press(e),
      pointerup: () => this.release(),
      pointercancel: () => this.release(),
    };
    for (const [type, fn] of Object.entries(handlers)) window.addEventListener(type, fn, true);
    const leave = e => { if (!e.relatedTarget) this.point(null); };
    const blur = () => { this.release(); this.point(null); };
    document.addEventListener("mouseout", leave);
    window.addEventListener("blur", blur);
    onUnload(() => {
      Services.prefs.removeObserver("zenith.core.glass-edge", watch);
      for (const [type, fn] of Object.entries(handlers)) window.removeEventListener(type, fn, true);
      document.removeEventListener("mouseout", leave);
      window.removeEventListener("blur", blur);
      for (const glass of this.lights.keys()) this.clear(glass);
    });
  },

  surface(target) {
    for (const [hit, part] of this.SURFACES) {
      const host = target?.closest?.(hit);
      if (host) return part ? host.querySelector(part) : host;
    }
    return null;
  },

  // The surface under the pointer (or none), and where on it.
  point(glass, e) {
    if (glass !== this.hovered) this.hovered = glass;
    if (glass && e) {
      const box = glass.getBoundingClientRect();
      glass.style.setProperty("--zth-press-x", `${Math.round(e.clientX - box.left)}px`);
      glass.style.setProperty("--zth-press-y", `${Math.round(e.clientY - box.top)}px`);
      if (!this.lights.has(glass)) {
        this.lights.set(glass, { level: 0 });
        glass.setAttribute("zenith-press", "true");
      }
    }
    this.run();
  },

  move(e) {
    if (!this.on && !this.lights.size) return;
    this.point(this.on ? this.surface(e.target) : null, e);
  },

  press(e) {
    if (!this.on || e.button !== 0) return;
    const glass = this.surface(e.target);
    if (!glass) return;
    this.pressed = glass;
    this.held = true;
    this.until = performance.now() + this.HOLD;
    this.point(glass, e);
  },

  release() {
    this.held = false;
  },

  // Where each light is heading: full while pressed (and for a moment
  // after), the hover strength under the pointer, otherwise nothing.
  target(glass, now) {
    if (glass === this.pressed && (this.held || now < this.until)) return 1;
    if (glass === this.pressed && !this.held && now >= this.until) this.pressed = null;
    return glass === this.hovered ? this.HOVER : 0;
  },

  run() {
    if (this.frame) return;
    let last = performance.now();
    const step = now => {
      this.frame = null;
      const dt = now - last;
      last = now;
      for (const [glass, light] of this.lights) {
        if (!glass.isConnected) {
          this.clear(glass);
          continue;
        }
        const goal = this.target(glass, now);
        if (light.level < goal) light.level = Math.min(goal, light.level + dt / this.RISE);
        else if (light.level > goal) light.level = Math.max(goal, light.level - dt / this.FADE);
        if (light.level <= 0 && goal === 0) {
          this.clear(glass);
          continue;
        }
        // An eased curve, so it starts and ends softly.
        glass.style.setProperty("--zth-press", (light.level * light.level * (3 - 2 * light.level)).toFixed(3));
      }
      if (this.lights.size) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  },

  clear(glass) {
    glass.removeAttribute("zenith-press");
    for (const p of ["--zth-press", "--zth-press-x", "--zth-press-y"]) glass.style.removeProperty(p);
    this.lights.delete(glass);
    if (this.hovered === glass) this.hovered = null;
    if (this.pressed === glass) this.pressed = null;
  },
};

/* --- Wallpaper (Windows): the desktop behind the window, drawn by Zenith ----
   Around the page (the docked sidebar, the gap round a rounded page) the
   desktop shows through, and Windows blurs it at one fixed strength. With
   Window material on Wallpaper (the default), Zenith draws your desktop
   wallpaper there itself, exactly where it sits on the screen, and Core
   blurs it by Frost and tints it like every other glass surface: so the
   docked sidebar looks like the floating one. Windows behind Zen don't show
   through; the wallpaper does (as with Mica, which is Windows' own blurred
   wallpaper).
   Every screen's own wallpaper comes from Windows' wallpaper service
   (IDesktopWallpaper, through js-ctypes), with where each screen is: all of
   them are drawn into one picture of the whole desktop, so a window on any
   screen, or across two, shows what's behind it. Without that service, the
   one picture in the registry is drawn for the window's screen. Pictures
   are fitted as Windows fits them (fill, fit, stretch, centre, tile, span),
   kept as one JPEG, and drawn again when a wallpaper (its file or its
   date), the screens or their scale change. */
const Desktop = {
  open() {
    if (this.lib !== undefined) return this.lib;
    this.lib = null;
    try {
      const { ctypes } = ChromeUtils.importESModule("resource://gre/modules/ctypes.sys.mjs");
      const ole32 = ctypes.open("ole32.dll");
      const user32 = ctypes.open("user32.dll");
      const P = ctypes.voidptr_t, HR = ctypes.int32_t, U32 = ctypes.uint32_t, WSTR = ctypes.char16_t.ptr;
      const GUID = new ctypes.StructType("GUID", [{ a: U32 }, { b: ctypes.uint16_t }, { c: ctypes.uint16_t }, { d: ctypes.uint8_t.array(8) }]);
      const RECT = new ctypes.StructType("RECT", [{ left: ctypes.int32_t }, { top: ctypes.int32_t }, { right: ctypes.int32_t }, { bottom: ctypes.int32_t }]);
      const INFO = new ctypes.StructType("MONITORINFO", [{ cbSize: U32 }, { monitor: RECT }, { work: RECT }, { flags: U32 }]);
      const guid = text => {
        const h = text.replace(/-/g, "");
        const g = new GUID();
        g.a = parseInt(h.slice(0, 8), 16);
        g.b = parseInt(h.slice(8, 12), 16);
        g.c = parseInt(h.slice(12, 16), 16);
        for (let i = 0; i < 8; i++) g.d[i] = parseInt(h.slice(16 + 2 * i, 18 + 2 * i), 16);
        return g;
      };
      this.lib = {
        ctypes, P, RECT, INFO,
        clsid: guid("C2CF3110-460E-4fc1-B9D0-8A1C0C9CC4BD"),
        iid: guid("B92B56A9-8B55-4E14-9A89-0199BBB6F93B"),
        create: ole32.declare("CoCreateInstance", ctypes.winapi_abi, HR, GUID.ptr, P, U32, GUID.ptr, P.ptr),
        free: ole32.declare("CoTaskMemFree", ctypes.winapi_abi, ctypes.void_t, P),
        monitorOf: user32.declare("MonitorFromWindow", ctypes.winapi_abi, P, P, U32),
        info: user32.declare("GetMonitorInfoW", ctypes.winapi_abi, ctypes.int32_t, P, INFO.ptr),
        // IDesktopWallpaper's methods: [place in its table, result, arguments].
        methods: {
          release: [2, U32, []],
          wallpaper: [4, HR, [WSTR, WSTR.ptr]],
          monitorAt: [5, HR, [U32, WSTR.ptr]],
          count: [6, HR, [U32.ptr]],
          rect: [7, HR, [WSTR, RECT.ptr]],
          colour: [9, HR, [U32.ptr]],
          position: [11, HR, [ctypes.int32_t.ptr]],
        },
      };
      onUnload(() => {
        ole32.close();
        user32.close();
      });
    } catch (e) {
      console.warn("[Zenith] wallpaper: Windows' wallpaper service isn't available", e);
    }
    return this.lib;
  },

  // Every attached screen: its wallpaper and where it is (device pixels).
  screens() {
    const L = this.open();
    if (!L) return null;
    const { ctypes } = L;
    const obj = L.P();
    if (L.create(L.clsid.address(), null, 0x17, L.iid.address(), obj.address()) < 0 || obj.isNull()) return null;
    const table = ctypes.cast(ctypes.cast(obj, L.P.ptr).contents, L.P.array(20).ptr).contents;
    const call = (name, ...args) => {
      const [slot, result, params] = L.methods[name];
      return ctypes.cast(table[slot], ctypes.FunctionType(ctypes.winapi_abi, result, [L.P, ...params]).ptr)(obj, ...args);
    };
    const text = out => {
      if (out.isNull()) return "";
      const s = out.readString();
      L.free(out);
      return s;
    };
    try {
      const count = ctypes.uint32_t(0);
      if (call("count", count.address()) < 0) return null;
      const list = [];
      for (let i = 0; i < count.value; i++) {
        const idOut = ctypes.char16_t.ptr();
        if (call("monitorAt", i, idOut.address()) < 0) continue;
        const id = text(idOut);
        const r = new L.RECT();
        if (call("rect", id, r.address()) !== 0) continue; // not attached
        const fileOut = ctypes.char16_t.ptr();
        const file = call("wallpaper", id, fileOut.address()) < 0 ? "" : text(fileOut);
        list.push({ file, rect: [r.left, r.top, r.right, r.bottom] });
      }
      const position = ctypes.int32_t(4), colour = ctypes.uint32_t(0);
      call("position", position.address());
      call("colour", colour.address());
      const c = colour.value;
      return {
        list,
        fit: ["center", "tile", "stretch", "fit", "fill", "span"][position.value] ?? "fill",
        colour: `${c & 255} ${(c >> 8) & 255} ${(c >> 16) & 255}`,
      };
    } finally {
      call("release");
    }
  },

  // The screen a window is on (device pixels).
  screenOf(win) {
    const L = this.open();
    if (!L) return null;
    try {
      const handle = win.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow).nativeHandle;
      const monitor = L.monitorOf(L.P(L.ctypes.UInt64(handle)), 2 /* nearest */);
      const info = new L.INFO();
      info.cbSize = L.INFO.size;
      if (!L.info(monitor, info.address())) return null;
      const m = info.monitor;
      return [m.left, m.top, m.right, m.bottom];
    } catch {
      return null;
    }
  },
};

const Wallpaper = {
  PREF: "zenith.plus.material-windows",
  DESKTOP: "Control Panel\\Desktop",
  MAX_PIXELS: 24e6, // a bigger desktop is drawn smaller (it's blurred anyway)
  // The last drawing, kept in the profile: shown at once when Zen starts,
  // and checked against the desktop a moment later (redrawn only if the
  // wallpaper changed).
  CACHE: "zenith.internal.wallpaper.cache",
  get file() {
    return PathUtils.join(PathUtils.profileDir, "zenith-wallpaper.jpg");
  },

  // A picture of your own instead (Settings › Window material › Wallpaper:
  // a picture of your own): copied into the profile, it covers the window,
  // not the desktop's place behind it.
  OWN: "zenith.plus.wallpaper-source", // "" Windows' wallpaper · "own"
  get ownFile() {
    return PathUtils.join(PathUtils.profileDir, "zenith-wallpaper-own");
  },

  init() {
    if (Services.appinfo.OS !== "WINNT") return;
    const refresh = () => this.refresh();
    Services.prefs.addObserver(this.PREF, refresh);
    Services.prefs.addObserver(this.OWN, refresh);
    window.addEventListener("focus", refresh);
    window.ZenithWallpaper = this; // for tools/checks
    // Settings' "Choose a picture…".
    const commandset = document.createXULElement("commandset"), command = document.createXULElement("command");
    command.id = "zenith-wallpaper-pick-command";
    command.addEventListener("command", () => this.pick());
    commandset.append(command);
    root.append(commandset);
    onUnload(() => {
      Services.prefs.removeObserver(this.PREF, refresh);
      Services.prefs.removeObserver(this.OWN, refresh);
      window.removeEventListener("focus", refresh);
      this.off();
    });
    this.fromCache().then(shown => {
      if (!shown) return this.refresh();
      // Shown from the cache: look at the desktop once Zen has settled.
      return new Promise(r => setTimeout(r, 1500)).then(() => window.requestIdleCallback(() => this.refresh(), { timeout: 3000 }));
    });
  },

  async fromCache() {
    if (Services.prefs.getStringPref(this.PREF, "") !== "" || Services.prefs.getStringPref(this.OWN, "") === "own") return false;
    try {
      const cache = JSON.parse(Services.prefs.getStringPref(this.CACHE, "") || "null");
      if (!cache?.sig) return false;
      const bytes = await IOUtils.read(this.file);
      const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
      this.url = url;
      this.sig = cache.sig;
      this.area = cache.area;
      this.anchor = cache.anchor;
      root.style.setProperty("--zth-wall", `url("${url}")`);
      root.setAttribute("zenith-wallpaper", "true");
      this.place(true);
      this.watching(true);
      return true;
    } catch {
      return false;
    }
  },

  async keep(blob, sig, area, anchor) {
    try {
      await IOUtils.write(this.file, new Uint8Array(await blob.arrayBuffer()));
      Services.prefs.setStringPref(this.CACHE, JSON.stringify({ sig, area, anchor }));
    } catch (e) {
      console.error("[Zenith] wallpaper cache", e);
    }
  },

  read(path, name) {
    const key = Cc["@mozilla.org/windows-registry-key;1"].createInstance(Ci.nsIWindowsRegKey);
    try {
      key.open(key.ROOT_KEY_CURRENT_USER, path, key.ACCESS_READ);
      try {
        return key.hasValue(name) ? key.readStringValue(name) : "";
      } finally {
        key.close();
      }
    } catch {
      return "";
    }
  },

  // Each screen's wallpaper from Windows' service (null without it).
  desktop() {
    return Desktop.screens();
  },

  // The screen this window is on, in device pixels.
  current() {
    return Desktop.screenOf(window);
  },

  // What to draw: every screen's picture and place, how pictures are fitted,
  // the colour around them, and the whole desktop's bounds (device pixels).
  async source() {
    const themes = PathUtils.join(Services.dirsvc.get("AppData", Ci.nsIFile).path, "Microsoft", "Windows", "Themes");
    const found = async (...files) => {
      for (const file of files) {
        if (!file) continue;
        try {
          const info = await IOUtils.stat(file);
          if (info.type === "regular") return { file, time: info.lastModified };
        } catch {}
      }
      return { file: null, time: 0 };
    };
    const shared = PathUtils.join(themes, "TranscodedWallpaper");
    const desk = this.desktop();
    if (desk?.list.length) {
      const screens = [];
      for (const [i, s] of desk.list.entries()) {
        const own = PathUtils.join(themes, `Transcoded_${String(i).padStart(3, "0")}`);
        screens.push({ ...(await found(s.file, own, shared)), rect: s.rect });
      }
      const area = screens.reduce((a, s) => [Math.min(a[0], s.rect[0]), Math.min(a[1], s.rect[1]),
                                             Math.max(a[2], s.rect[2]), Math.max(a[3], s.rect[3])],
                                  [Infinity, Infinity, -Infinity, -Infinity]);
      return { screens, area, fit: desk.fit, colour: desk.colour, scale: devicePixelRatio };
    }
    // The registry's one picture, for the window's screen.
    const W = Math.round(screen.width * devicePixelRatio), H = Math.round(screen.height * devicePixelRatio);
    const fit = this.read(this.DESKTOP, "TileWallpaper") === "1" ? "tile"
      : { 0: "center", 2: "stretch", 6: "fit", 10: "fill", 22: "span" }[this.read(this.DESKTOP, "WallpaperStyle")] ?? "fill";
    return {
      screens: [{ ...(await found(this.read(this.DESKTOP, "WallPaper"), shared)), rect: [0, 0, W, H] }],
      area: [0, 0, W, H], fit, colour: this.read("Control Panel\\Colors", "Background") || "0 0 0",
      scale: devicePixelRatio, single: true,
    };
  },

  async refresh() {
    if (Services.prefs.getStringPref(this.PREF, "") !== "") return this.off();
    if (Services.prefs.getStringPref(this.OWN, "") === "own" && (await IOUtils.exists(this.ownFile))) return this.showOwn();
    if (this.ownSize) this.off(); // (back from a picture of your own)
    if (this.busy) return;
    this.busy = true;
    try {
      const t0 = performance.now();
      const src = await this.source();
      const sig = JSON.stringify(src);
      const t1 = performance.now();
      let drawn = null;
      if (sig !== this.sig) {
        drawn = await this.render(src);
        (window.zenithStartup ??= []).push({ script: "plus", name: "wallpaper: read, drew", at: Math.round(t0),
                                             ms: +(t1 - t0).toFixed(1), drew: +(performance.now() - t1).toFixed(1) });
        if (this.url) URL.revokeObjectURL(this.url);
        this.url = URL.createObjectURL(drawn);
        this.sig = sig;
        root.style.setProperty("--zth-wall", `url("${this.url}")`);
        root.setAttribute("zenith-wallpaper", "true");
        window.dispatchEvent(new CustomEvent("ZenithWallpaperDrawn"));
      }
      this.area = src.area;
      // The window's screen: where the drawing is anchored.
      const cur = src.single ? null : this.current();
      this.anchor = (cur && src.screens.find(s => s.rect.join() === cur.join())?.rect) ?? src.screens[0].rect;
      this.place(true);
      this.watching(true);
      if (drawn) this.keep(drawn, sig, this.area, this.anchor);
    } catch (e) {
      console.error("[Zenith] wallpaper", e);
      this.off();
    } finally {
      this.busy = false;
    }
  },

  // The whole desktop as one JPEG (smaller if it's very big), as a blob.
  async render(src) {
    const [L, T, R, B] = src.area;
    // Each picture file read once (IOUtils reads away from the window).
    const files = new Map();
    for (const s of src.screens) {
      if (s.file && !files.has(s.file)) files.set(s.file, await IOUtils.read(s.file));
    }
    const job = {
      area: src.area,
      k: Math.min(1, Math.sqrt(this.MAX_PIXELS / ((R - L) * (B - T)))),
      colour: `rgb(${src.colour.trim().split(/\s+/).join(" ")})`,
      fit: src.fit,
      screens: src.screens.map(s => ({ rect: s.rect, bytes: s.file ? files.get(s.file) : null })),
    };
    try {
      return await this.paintAway(job, [...files.values()].map(b => b.buffer));
    } catch (e) {
      console.warn("[Zenith] wallpaper: drawing in the window instead of a worker", e);
      return (await import(await this.painter())).paint(job);
    }
  },

  // plus/pages/wallpaper.mjs (JS/zenith-pages with the manual install).
  async painter() {
    if (this.painterUrl) return this.painterUrl;
    for (const d of ["../pages/", "zenith-pages/"]) {
      const url = new URL(`${d}wallpaper.mjs`, import.meta.url).href;
      if (await fetch(url).then(r => r.ok, () => false)) return (this.painterUrl = url);
    }
    throw new Error("plus/pages/wallpaper.mjs isn't there");
  },

  // The drawing, done by a worker on its own thread.
  async paintAway(job, transfer) {
    if (!this.worker) {
      this.worker = new Worker(await this.painter(), { type: "module" });
      this.waiting = new Map();
      this.worker.onmessage = ({ data }) => {
        const done = this.waiting.get(data.id);
        this.waiting.delete(data.id);
        if (data.error) done?.reject(new Error(data.error));
        else done?.resolve(data.blob);
      };
      this.worker.onerror = e => {
        e.preventDefault?.();
        for (const done of this.waiting.values()) done.reject(new Error(e.message || "the worker failed"));
        this.waiting.clear();
        this.worker.terminate();
        this.worker = null;
      };
      onUnload(() => this.worker?.terminate());
    }
    const id = (this.jobs = (this.jobs ?? 0) + 1);
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ ...job, id }, transfer);
    });
  },


  // Where the desktop's top-left corner is, from the window's, in CSS
  // pixels: the window's screen is where screen.left/top say, and the rest
  // of the desktop is placed around it.
  place(force = false) {
    if (!this.url) return;
    const dpr = devicePixelRatio;
    const here = [screen.left, screen.top, screen.width, screen.height, dpr].join();
    // Another screen (or scale): which screen, and maybe the drawing, again.
    if (this.here && here !== this.here) {
      this.here = here;
      this.refresh();
      return;
    }
    this.here = here;
    const [L, T, R, B] = this.area, a = this.anchor;
    const at = [screen.left - mozInnerScreenX + (L - a[0]) / dpr, screen.top - mozInnerScreenY + (T - a[1]) / dpr,
                (R - L) / dpr, (B - T) / dpr].map(v => Math.round(v * 100) / 100);
    const key = at.join();
    if (!force && key === this.at) return;
    this.at = key;
    ["x", "y", "w", "h"].forEach((n, i) => root.style.setProperty(`--zth-wall-${n}`, `${at[i]}px`));
  },

  // The window has no "moved" event: while a wallpaper is shown, its place
  // is checked a few times a second (cheap; not while it's minimised). A
  // new wallpaper shows when Zen comes back to the front, or within 15
  // seconds (a slideshow).
  watching(on) {
    if (on === !!this.timers) return;
    if (on) {
      this.timers = [setInterval(() => document.hidden || this.place(), 250),
                     setInterval(() => document.hidden || this.refresh(), 15000)];
    } else {
      this.timers.forEach(clearInterval);
      this.timers = null;
    }
  },

  // Your picture, covering the window (centred, cropped to fit).
  async showOwn() {
    try {
      const stat = await IOUtils.stat(this.ownFile);
      const sig = `own:${stat.lastModified}:${stat.size}`;
      if (sig !== this.sig) {
        const blob = new Blob([await IOUtils.read(this.ownFile)]);
        const bitmap = await createImageBitmap(blob);
        this.ownSize = [bitmap.width, bitmap.height];
        bitmap.close();
        if (this.url) URL.revokeObjectURL(this.url);
        this.url = URL.createObjectURL(blob);
        this.sig = sig;
        root.style.setProperty("--zth-wall", `url("${this.url}")`);
        root.setAttribute("zenith-wallpaper", "true");
        window.dispatchEvent(new CustomEvent("ZenithWallpaperDrawn"));
      }
      this.watching(false);
      this.cover();
      if (!this.onResize) {
        this.onResize = () => this.cover();
        window.addEventListener("resize", this.onResize);
      }
    } catch (e) {
      console.error("[Zenith] your wallpaper", e);
      this.off();
    }
  },

  cover() {
    const [iw, ih] = this.ownSize ?? [1, 1], W = window.innerWidth, H = window.innerHeight, k = Math.max(W / iw, H / ih);
    const w = Math.round(iw * k), h = Math.round(ih * k);
    const at = [Math.round((W - w) / 2), Math.round((H - h) / 2), w, h];
    this.at = at.join();
    ["x", "y", "w", "h"].forEach((n, i) => root.style.setProperty(`--zth-wall-${n}`, `${at[i]}px`));
  },

  // Choose a picture: it's copied into the profile (the original can move).
  async pick() {
    const fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
    fp.init(window.browsingContext, "A picture behind Zen", Ci.nsIFilePicker.modeOpen);
    fp.appendFilters(Ci.nsIFilePicker.filterImages);
    const result = await new Promise(resolve => fp.open(resolve));
    if (result !== Ci.nsIFilePicker.returnOK || !fp.file) return;
    try {
      await IOUtils.copy(fp.file.path, this.ownFile);
      this.sig = null;
      // (Window material › Wallpaper, which draws it.)
      Services.prefs.clearUserPref(this.PREF);
      if (Services.prefs.getStringPref(this.OWN, "") === "own") this.refresh();
      else Services.prefs.setStringPref(this.OWN, "own");
    } catch (e) {
      console.error("[Zenith] your wallpaper", e);
      hint("That picture couldn't be copied");
    }
  },

  off() {
    if (this.onResize) window.removeEventListener("resize", this.onResize);
    this.onResize = this.ownSize = null;
    this.watching(false);
    root.removeAttribute("zenith-wallpaper");
    for (const n of ["", "-x", "-y", "-w", "-h"]) root.style.removeProperty(`--zth-wall${n}`);
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = this.sig = this.at = this.here = null;
  },
};

/* --- See-through Zen pages ------------------------------------------------
   With "See-through Zen pages" on, Zen's own pages (Settings, Add-ons,
   about:config, Downloads and the other about: pages that run inside Zen
   itself) show the window's glass behind them, like the docked sidebar:
   their page colour goes, boxes and cards turn half see-through, and
   headers that stay put are clear too (frosting them read as a darker
   band). Only that one page is see-through:
   its <browser> gets Firefox's "transparent" attribute, which Firefox
   checks as it paints pages that run inside it. Web pages run in other
   processes and decide on it when they're created, so the attribute goes
   before a tab switches to one (otherwise a page without a background of
   its own would be see-through too, which is what the global
   browser.tabs.allow_transparent_browser does; Zenith leaves that alone). */
const SeeThroughPages = {
  PREF: "zenith.plus.see-through-pages",
  GLOBAL: "browser.tabs.allow_transparent_browser",
  SHEET: "data:text/css," + encodeURIComponent(`
    :root {
      background: transparent !important;
      --zth-canvas: var(--background-color-canvas);
      --zth-box: var(--background-color-box);
    }
    :root > * {
      --background-color-canvas: transparent !important;
      --background-color-box: color-mix(in srgb, var(--zth-box) 70%, transparent) !important;
      --in-content-box-background: color-mix(in srgb, var(--zth-box) 70%, transparent) !important;
      --card-background-color: color-mix(in srgb, var(--zth-box) 70%, transparent) !important;
      --table-row-background-color: transparent !important;
      --table-row-background-color-alternate: color-mix(in srgb, var(--zth-box) 45%, transparent) !important;
    }
    #search-container, .sticky-container, #process-thead, .main-heading, .main-search {
      background: transparent !important;
      backdrop-filter: none !important;
      box-shadow: none !important;
    }`),

  init() {
    const apply = () => {
      this.on = Services.prefs.getBoolPref(this.PREF, false);
      for (const b of gBrowser.browsers) this.update(b);
    };
    this.listener = {
      onLocationChange: (browser, webProgress) => {
        if (webProgress.isTopLevel) this.update(browser);
      },
    };
    // Before a tab's page moves to another process (a web page): no
    // longer see-through.
    const before = e => this.clear(e.target.linkedBrowser ?? e.target);
    gBrowser.addTabsProgressListener(this.listener);
    window.addEventListener("BeforeTabRemotenessChange", before, true);
    window.addEventListener("WillChangeBrowserRemoteness", before, true);
    Services.prefs.addObserver(this.PREF, apply);
    onUnload(() => {
      gBrowser.removeTabsProgressListener(this.listener);
      window.removeEventListener("BeforeTabRemotenessChange", before, true);
      window.removeEventListener("WillChangeBrowserRemoteness", before, true);
      Services.prefs.removeObserver(this.PREF, apply);
    });
    apply();
  },

  wanted(browser) {
    const uri = browser.currentURI;
    // (Not Zenith's own tab manager page, which reads better on its own
    // background; Zenith's start page always, it's made for the glass.)
    if (browser.isRemoteBrowser || !uri?.schemeIs("about")) return false;
    if (uri.spec.startsWith("about:zenith-start")) return true;
    return this.on && uri.spec !== "about:blank" && !uri.spec.startsWith("about:zenith-tabs");
  },

  update(browser) {
    if (!this.wanted(browser)) return this.clear(browser);
    if (!Services.prefs.getBoolPref(this.GLOBAL, false)) browser.setAttribute("transparent", "true");
    browser.setAttribute("zenith-see-through", "true");
    const utils = browser.contentWindow?.windowUtils;
    if (!utils) return;
    try {
      utils.removeSheetUsingURIString(this.SHEET, utils.USER_SHEET);
    } catch {}
    utils.loadSheetUsingURIString(this.SHEET, utils.USER_SHEET);
  },

  clear(browser) {
    if (!browser?.hasAttribute?.("zenith-see-through")) return;
    if (!Services.prefs.getBoolPref(this.GLOBAL, false)) browser.removeAttribute("transparent");
    browser.removeAttribute("zenith-see-through");
    try {
      const utils = browser.contentWindow?.windowUtils;
      utils?.removeSheetUsingURIString(this.SHEET, utils.USER_SHEET);
    } catch {}
  },
};

/* --- Window material: Windows' backdrop, macOS vibrancy, Linux see-through -
   Zen draws its window over the system's own material, set by a few number
   and switch settings Zen's mod settings can't hold. The Plus settings for
   each platform write them ("Zen default" hands them back). Windows and
   macOS switch at once; Linux needs a restart. A value you had set yourself
   before Zenith took over is kept and put back. */
const WindowMaterial = {
  PREFS: ["zenith.plus.material-windows", "zenith.plus.material-macos", "zenith.plus.material-linux"],

  // The platform's settings and the values Zenith wants (null: Zen's own).
  wanted() {
    const s = name => Services.prefs.getStringPref(name, "");
    switch (Services.appinfo.OS) {
      case "WINNT": {
        // "" is Wallpaper (Zenith draws it; see Wallpaper below) and "zen"
        // Zen's own: both leave Windows' backdrop to Zen.
        const v = s("zenith.plus.material-windows");
        const own = v === "" || v === "zen";
        return {
          "widget.windows.mica": own ? null : v !== "off",
          "widget.windows.mica.toplevel-backdrop": { auto: 0, mica: 1, acrylic: 2, "mica-alt": 3 }[v] ?? null,
        };
      }
      case "Darwin": {
        const v = s("zenith.plus.material-macos");
        const material = { hud: 1, fullscreen: 2, popover: 3, menu: 4, tooltip: 5, header: 6, under: 7 }[v];
        return { "zen.widget.macos.window-vibrancy": v ? v !== "off" : null, "zen.widget.macos.window-material": material ?? null };
      }
      default: {
        const v = s("zenith.plus.material-linux");
        return { "zen.widget.linux.transparency": v ? v === "on" : null };
      }
    }
  },

  init() {
    const apply = () => this.apply();
    this.PREFS.forEach(p => Services.prefs.addObserver(p, apply));
    onUnload(() => this.PREFS.forEach(p => Services.prefs.removeObserver(p, apply)));
    this.apply();
  },

  apply() {
    Bridge.apply("material", this.wanted());
  },
};

/* --- Bridge: Zen and Firefox settings that Zenith sets for you ------------
   Window material and scroll feel are made of Zen's and Firefox's own
   settings, which a mod's settings can't hold. The first time Zenith
   changes one, your own value (or that you had none) is kept under
   zenith.internal.<kind>.<setting>; when Zenith's setting goes back to
   "Zen's own", that value is put back. */
const Bridge = {
  // wanted: { setting: value, or null for "give it back" }
  apply(kind, wanted) {
    const P = Services.prefs;
    for (const [pref, value] of Object.entries(wanted)) {
      const owned = `zenith.internal.${kind}.${pref}`;
      if (value === null) {
        if (!P.prefHasUserValue(owned)) continue;
        const saved = P.getStringPref(owned, "");
        if (saved === "") P.clearUserPref(pref);
        else this.set(pref, JSON.parse(saved));
        P.clearUserPref(owned);
        continue;
      }
      if (!P.prefHasUserValue(owned)) P.setStringPref(owned, P.prefHasUserValue(pref) ? JSON.stringify(this.get(pref)) : "");
      if (this.get(pref) !== value) this.set(pref, value);
    }
  },

  get(pref) {
    const P = Services.prefs;
    switch (P.getPrefType(pref)) {
      case P.PREF_BOOL: return P.getBoolPref(pref);
      case P.PREF_INT: return P.getIntPref(pref);
      case P.PREF_STRING: return P.getStringPref(pref);
      default: return undefined;
    }
  },

  set(pref, value) {
    const P = Services.prefs;
    if (typeof value === "boolean") P.setBoolPref(pref, value);
    else if (typeof value === "number") P.setIntPref(pref, value);
    else P.setStringPref(pref, value);
  },
};
window.ZenithBridge = Bridge; // Zenith's local AI turns Firefox's AI on through it

/* --- Scroll feel: one setting for how pages scroll ------------------------
   For the mouse wheel and the keyboard (arrows, Page Up/Down, Space); a
   touchpad moves the page with your fingers and isn't changed. Zen's own
   (the default) leaves it to Zen: a short glide. Instant jumps; Quick is a
   crisp, short ease; Smooth an even, slower one; macOS-like glides further
   (1.6 times the distance) and settles softly, bouncing at the ends.
   Measured with real wheel turns (tools/checks/r38): where one notch has
   got to after 50, 100, 200, 400, 800ms. Written into Firefox's scrolling
   settings through the bridge. */
const ScrollFeel = {
  PREF: "zenith.plus.scroll",
  PRESETS: {
    instant: { "general.smoothScroll": false },
    quick: {
      "general.smoothScroll": true,
      "general.smoothScroll.msdPhysics.enabled": false,
      "general.smoothScroll.mouseWheel.durationMinMS": 60,
      "general.smoothScroll.mouseWheel.durationMaxMS": 120,
    },
    smooth: {
      "general.smoothScroll": true,
      "general.smoothScroll.msdPhysics.enabled": false,
      "general.smoothScroll.mouseWheel.durationMinMS": 300,
      "general.smoothScroll.mouseWheel.durationMaxMS": 450,
    },
    glide: {
      "general.smoothScroll": true,
      "general.smoothScroll.msdPhysics.enabled": true,
      "general.smoothScroll.msdPhysics.motionBeginSpringConstant": 80,
      "general.smoothScroll.msdPhysics.regularSpringConstant": 60,
      "general.smoothScroll.msdPhysics.slowdownSpringConstant": 30,
      "mousewheel.default.delta_multiplier_y": 320,
      "apz.overscroll.enabled": true,
    },
  },

  wanted() {
    const chosen = this.PRESETS[Services.prefs.getStringPref(this.PREF, "")] ?? {};
    const all = new Set(Object.values(this.PRESETS).flatMap(Object.keys));
    return Object.fromEntries([...all].map(pref => [pref, chosen[pref] ?? null]));
  },

  init() {
    const apply = () => Bridge.apply("scroll", this.wanted());
    Services.prefs.addObserver(this.PREF, apply);
    onUnload(() => Services.prefs.removeObserver(this.PREF, apply));
    apply();
  },
};

/* --- Notices on top ------------------------------------------------------------
   Zen's toasts ("Copied link") live inside the page's column, under anything
   over the page (Zenith's settings panel); moved beside Zenith's own notices,
   they show over it. */
function noticesOnTop() {
  const toasts = document.getElementById("zen-toast-container");
  const wrapper = document.getElementById("zen-main-app-wrapper");
  if (toasts && wrapper && toasts.parentNode !== wrapper) wrapper.append(toasts);
}

/* --- A short note at the foot of the page (focus mode) -------------------- */

// (Also the launcher's, for "Copied".)
window.ZenithHint = text => hint(text);

function hint(text) {
  let pill = document.getElementById("zenith-hint");
  if (!pill) {
    pill = el("div", { id: "zenith-hint" });
    (document.getElementById("zen-main-app-wrapper") ?? document.body).append(pill);
  }
  pill.textContent = text;
  pill.removeAttribute("show");
  void pill.offsetWidth; // start the fade again
  pill.setAttribute("show", "true");
  clearTimeout(hint.timer);
  hint.timer = setTimeout(() => pill.removeAttribute("show"), 1600);
}

/* --- Focus mode: Alt+Z puts everything away ----------------------------------
   For reading or watching: the sidebar hides (compact mode, if it wasn't
   already), the top toolbar too (Zen's own "hide the toolbar" for the
   while), and so do the edges, the minimap, pills, the workspace dots,
   the bookmarks bar and the link address at the bottom; whatever was open
   closes (Firefox's sidebar, Zenith's bookmarks, Zen's Library, the
   settings panel, the switcher, the find bar, menus). You can open any of
   them again while focused. The sharing alarm still shows.
   The page too (see plus/pages/focus-page.sys.mjs), the tab you're on and
   any you switch to: a video site becomes a place to watch (Focus mode ›
   Video sites), an article gets a reading view over the page, and any
   other page that's mostly reading is tidied (Focus mode › Pages). One
   pill says focus mode is on, then what was done, with "Show the page"
   (this tab, now) and "Not on <site>" (added to the sites focus mode
   leaves alone, Focus mode › Sites left alone).
   Alt+Z again brings everything back: compact mode and the toolbar as they
   were, what was open opens again, pages as they were (nothing reloads).
   Focus mode is for the site you're on (Focus mode › On for): its tabs,
   and pages on it you go to; on another site's tab the browser is as it
   was, and back on the site it's focused again. Or for every site. */
const FocusMode = {
  PREF: "zenith.plus.focus-key",
  PAGES: "zenith.plus.focus-pages", // "" reading view, tidy · reader (no tidy) · off
  SKIP: "zenith.plus.focus-skip", // sites left alone: "example.com, news.site"
  VIDEO: "zenith.plus.focus-video", // video sites, a place to watch; its parts: focus-video-<part>
  SCOPE: "zenith.plus.focus-scope", // "" the site you're on · all: every site
  PARTS: { search: true, description: true, playlist: true, comments: false, subscriptions: false },

  // (The browser's part: focused for the tab you're on.)
  get on() {
    return root.hasAttribute("zenith-focus");
  },

  get scope() {
    return Services.prefs.getStringPref(this.SCOPE, "") === "all" ? "all" : "site";
  },

  // A tab's site, as focus mode counts them (example.com for
  // news.example.com too).
  siteOf(tab) {
    const uri = tab?.linkedBrowser?.currentURI;
    if (!uri) return "";
    try {
      return Services.eTLD.getBaseDomain(uri);
    } catch {
      return uri.asciiHost || uri.spec;
    }
  },

  focused(tab) {
    return !!this.everywhere || !!this.sites?.has(this.siteOf(tab));
  },

  get pages() {
    return Services.prefs.getStringPref(this.PAGES, "") || "tidy";
  },

  get skipped() {
    return Services.prefs.getStringPref(this.SKIP, "").split(/[\s,]+/).map(s => s.trim().toLowerCase().replace(/^www\./, "")).filter(Boolean);
  },

  skips(host) {
    host = (host || "").toLowerCase().replace(/^www\./, "");
    return !!host && this.skipped.some(s => host === s || host.endsWith(`.${s}`));
  },

  // Alt+Z: on or off for the site you're on (or every site).
  toggle(want) {
    const tab = gBrowser.selectedTab, site = this.siteOf(tab);
    this.sites ??= new Set();
    want ??= !this.focused(tab);
    if (want === this.focused(tab)) return;
    this.changed ??= new Map(); // tab → what was done to its page
    if (want && this.scope === "all") this.everywhere = true;
    else if (want) this.sites.add(site);
    else if (this.everywhere || this.scope === "all") return this.off();
    else {
      this.sites.delete(site);
      this.restorePages(t => this.siteOf(t) === site);
    }
    this.follow(this.everywhere || this.sites.size > 0);
    this.browser(this.focused(tab), true);
    if (want) this.page(tab);
  },

  // Off everywhere.
  off() {
    this.everywhere = false;
    this.sites?.clear();
    this.follow(false);
    this.restorePages();
    this.browser(false, true);
  },

  // The browser around the page: away (compact, no toolbar, what's open
  // closed) or back as it was.
  browser(want, told) {
    if (want === this.on) return;
    const compact = window.gZenCompactModeManager;
    if (want) {
      this.madeCompact = !!compact && !compact.preference;
      if (this.madeCompact) compact.preference = true;
      root.setAttribute("zenith-focus", "true");
      // (The top toolbar, when Zen shows one: hidden as compact mode can.)
      if (!Services.prefs.getBoolPref("zen.view.use-single-toolbar", true)) Bridge.apply("focus", { "zen.view.compact.hide-toolbar": true });
      this.putAway();
      if (told) {
        const where = this.everywhere ? "Focus mode" : `Focus mode on ${this.siteOf(gBrowser.selectedTab)}`;
        this.say(null, Services.prefs.getBoolPref(this.PREF, true) ? `${where} · Alt+Z to leave` : where);
      }
    } else {
      root.removeAttribute("zenith-focus");
      if (this.madeCompact && compact?.preference) compact.preference = false;
      this.madeCompact = false;
      Bridge.apply("focus", { "zen.view.compact.hide-toolbar": null });
      this.bringBack();
      this.pill?.removeAttribute("show");
    }
  },

  // The tab you're on now: focused or not, as its site is.
  onTab() {
    const tab = gBrowser.selectedTab, on = this.focused(tab);
    this.browser(on, false);
    if (on) this.page(tab);
  },

  // Whatever's open closes as focus mode starts; what it was is kept, to
  // open again as focus mode ends.
  putAway() {
    const quietly = fn => {
      try {
        return fn();
      } catch {
        return null;
      }
    };
    const was = (this.was = {});
    quietly(() => {
      if (window.SidebarController?.isOpen) {
        was.sidebar = window.SidebarController.currentID;
        window.SidebarController.hide();
      }
    });
    quietly(() => {
      const P = window.ZenithBookmarks?.Panel;
      if (P?.node && !P.node.hidden) {
        was.bookmarks = true;
        P.hide();
      }
    });
    quietly(() => {
      const L = window.ZenithLive;
      if (L?.host && !L.host.hidden) {
        was.live = true;
        L.close();
      }
    });
    quietly(() => window.ZenithSwitcher?.hide?.());
    quietly(() => {
      const bar = gBrowser.getCachedFindBar?.();
      if (bar && !bar.hidden) {
        was.find = gBrowser.selectedTab;
        bar.close();
      }
    });
    quietly(() => {
      const lib = document.querySelector("zen-library");
      if (lib && (lib.hasAttribute("open") || !lib.isHidden?.())) {
        was.library = lib.activeTab || true;
        lib.onKeyDown?.({ key: "Escape", keyCode: 27, preventDefault() {}, stopPropagation() {}, target: lib });
      }
    });
    for (const p of document.querySelectorAll("panel[panelopen='true'], menupopup[open]")) quietly(() => p.hidePopup());
  },

  bringBack() {
    const was = this.was ?? {};
    this.was = null;
    const quietly = fn => {
      try {
        fn();
      } catch (e) {
        console.error("[Zenith] focus mode: opening again", e);
      }
    };
    if (was.sidebar) quietly(() => window.SidebarController?.show(was.sidebar));
    if (was.bookmarks) quietly(() => window.ZenithBookmarks?.Panel?.show());
    if (was.live) quietly(() => window.ZenithLive?.open());
    if (was.find?.isConnected && was.find.selected) quietly(() => gBrowser.getFindBar(was.find).then(bar => bar.open()));
    if (was.library) {
      quietly(() => {
        const lib = document.querySelector("zen-library");
        const open = lib && (lib.hasAttribute("open") || !lib.isHidden?.());
        if (!open) document.getElementById("cmd_zenToggleLibrary")?.doCommand();
        if (typeof was.library === "string" && lib) lib.activeTab = was.library;
      });
    }
  },

  // While focused: the tab you switch to, and pages loading in it.
  follow(on) {
    if (on && this.onSelect) return;
    if (on) {
      this.onSelect = () => this.onTab();
      this.progress = {
        onStateChange: (browser, webProgress, request, flags) => {
          const done = flags & Ci.nsIWebProgressListener.STATE_STOP && flags & Ci.nsIWebProgressListener.STATE_IS_WINDOW;
          if (done && webProgress?.isTopLevel && browser === gBrowser.selectedBrowser) this.onTab();
        },
      };
      gBrowser.tabContainer.addEventListener("TabSelect", this.onSelect);
      gBrowser.addTabsProgressListener(this.progress);
    } else if (this.onSelect) {
      gBrowser.tabContainer.removeEventListener("TabSelect", this.onSelect);
      gBrowser.removeTabsProgressListener(this.progress);
      this.onSelect = this.progress = null;
    }
  },

  actor(browser) {
    return PageActors.in(browser, "ZenithFocus", "focus-page.sys.mjs");
  },

  // What to keep on video sites (each its own setting).
  get keep() {
    return Object.fromEntries(Object.entries(this.PARTS).map(([part, on]) => [part, Services.prefs.getBoolPref(`${this.VIDEO}-${part}`, on)]));
  },

  // The page you're on: a place to watch on a video site, a reading view
  // for an article, or tidied; each only once per page.
  async page(tab) {
    const mode = this.pages, video = Services.prefs.getBoolPref(this.VIDEO, true), browser = tab?.linkedBrowser;
    if ((mode === "off" && !video) || !browser || !this.focused(tab)) return;
    const uri = browser.currentURI;
    if (!/^https?$/.test(uri?.scheme ?? "") || this.skips(uri.host)) return;
    // (Firefox works out whether it's an article a moment after it loads.)
    for (let i = 0; i < 12 && !browser.isArticle && browser.webProgress?.isLoadingDocument; i++) await new Promise(r => setTimeout(r, 250));
    await new Promise(r => setTimeout(r, 300));
    if (!this.focused(tab) || tab !== gBrowser.selectedTab || this.changed?.get(tab)?.spec === uri.spec) return;
    const actor = await this.actor(browser);
    if (!actor) return;
    const ask = (name, data) => actor.sendQuery(name, data).catch(() => false);
    const kind = (await ask("kind")) || {};
    // (An article with a video in it is still an article; the reading view
    // only for what Firefox itself takes for an article.)
    let done = null;
    if (video && (kind.site || (kind.video && !browser.isArticle)) && (await ask("watch", this.keep))) done = "watch";
    else if (mode !== "off" && browser.isArticle && (await ask("read"))) done = "read";
    else if (mode === "tidy" && kind.reading && (await ask("tidy"))) done = "tidy";
    if (!done) return;
    this.changed?.set(tab, { spec: uri.spec, done });
    this.say(tab, done);
  },

  // Each page as it was (those that pass which()).
  async restorePages(which = () => true) {
    for (const tab of [...(this.changed?.keys() ?? [])]) {
      if (!tab.isConnected || !which(tab)) continue;
      this.changed.delete(tab);
      const actor = await this.actor(tab.linkedBrowser);
      actor?.sendAsyncMessage("undo");
    }
  },

  // The pill: focus mode is on (no tab), then what was done to the page,
  // and two ways out.
  say(tab, done) {
    if (!this.pill) {
      const pill = (this.pill = el("div", { id: "zenith-focus-pill" }));
      const text = el("span", { class: "what" });
      const page = el("button", { type: "button" });
      const site = el("button", { type: "button" });
      page.textContent = "Show the page";
      pill.append(text, page, site);
      (document.getElementById("zen-main-app-wrapper") ?? document.body).append(pill);
      page.addEventListener("click", () => this.leaveAlone(this.pillTab, false));
      site.addEventListener("click", () => this.leaveAlone(this.pillTab, true));
      pill.addEventListener("mouseenter", () => clearTimeout(this.pillTimer));
      pill.addEventListener("mouseleave", () => this.hidePillSoon());
      this.pillParts = { text, site };
    }
    this.pillTab = tab;
    this.pill.toggleAttribute("buttons", !!tab);
    if (tab) {
      const host = tab.linkedBrowser.currentURI?.host?.replace(/^www\./, "") ?? "";
      this.pillParts.text.textContent = {
        read: "Reading view",
        watch: "A place to watch: recommendations, Shorts and autoplay are gone",
        tidy: "Tidied: banners and clutter hidden",
      }[done];
      this.pillParts.site.textContent = `Not on ${host}`;
    } else {
      this.pillParts.text.textContent = done;
    }
    this.pill.removeAttribute("show");
    void this.pill.offsetWidth; // (the same pill again: it comes up again)
    this.pill.setAttribute("show", "true");
    this.hidePillSoon(tab ? 6000 : 1800);
  },

  hidePillSoon(ms = 6000) {
    clearTimeout(this.pillTimer);
    this.pillTimer = setTimeout(() => this.pill?.removeAttribute("show"), ms);
  },

  // "Show the page": as it is, for this page; "Not on <site>": and never
  // again on this site.
  async leaveAlone(tab, site) {
    this.pill?.removeAttribute("show");
    if (!tab?.isConnected) return;
    if (site) {
      const host = tab.linkedBrowser.currentURI?.host?.replace(/^www\./, "");
      if (host && !this.skips(host)) Services.prefs.setStringPref(this.SKIP, [...this.skipped, host].join(", "));
      this.say(null, `Focus mode leaves ${host} alone (Zenith › Keys › Focus mode › Sites left alone)`);
    }
    const actor = await this.actor(tab.linkedBrowser);
    actor?.sendAsyncMessage("undo");
    // (This page stays as it is until it changes.)
    this.changed?.set(tab, { spec: tab.linkedBrowser.currentURI?.spec, done: null });
  },

  init() {
    const commandset = document.createXULElement("commandset");
    const command = document.createXULElement("command");
    command.id = "zenith-focus-command";
    command.addEventListener("command", () => this.toggle());
    commandset.append(command);
    const keyset = document.createXULElement("keyset");
    keyset.id = "zenith-focus-keys";
    const key = document.createXULElement("key");
    key.id = "zenith-focus-key";
    key.setAttribute("modifiers", "alt");
    key.setAttribute("key", "Z");
    key.setAttribute("reserved", "true");
    key.setAttribute("command", "zenith-focus-command");
    keyset.append(key);
    root.append(commandset, keyset);
    const watch = () => {
      const on = Services.prefs.getBoolPref(this.PREF, true);
      key.toggleAttribute("disabled", !on);
      if (!on) this.off();
    };
    Services.prefs.addObserver(this.PREF, watch);
    onUnload(() => Services.prefs.removeObserver(this.PREF, watch));
    watch();
    // On YouTube, always: no picture-in-picture for the previews that play
    // as the pointer passes over a video (Firefox's button on them broke
    // the preview and the page).
    PageActors.child("ZenithYouTube", "focus-page.sys.mjs", { loadstart: { capture: true }, play: { capture: true } },
                     ["*://*.youtube.com/*", "*://youtube.com/*"]);
    // (Zen quit while focused: its toolbar setting back as it was.)
    if (!this.on && Services.prefs.prefHasUserValue("zenith.internal.focus.zen.view.compact.hide-toolbar") &&
        Services.wm.getMostRecentWindow("navigator:browser") === window) Bridge.apply("focus", { "zen.view.compact.hide-toolbar": null });
    window.ZenithFocus = this; // the switcher's :focus
  },
};

/* --- Workspace dots and flash ----------------------------------------------
   Waybar-style dots at the top of the page, one per space, the current one
   long and in its colour, with its name: shown for a moment when you switch
   (or always, dimmed until then). The flash is the top of the page lighting
   up in the new space's colour as you arrive. That colour is the one Zen
   actually paints for the space (the most vivid of its colours, brightened
   enough to read as a light), taken as Zen paints it: a space's saved theme
   doesn't always say. */
const Spaces = {
  DOTS: "zenith.plus.workspace-dots",
  FLASH: "zenith.plus.workspace-flash",

  init() {
    const W = window.gZenWorkspaces;
    if (!W?.addChangeListeners) return;
    const box = document.getElementById("tabbrowser-tabbox");
    this.dots = el("div", { id: "zenith-dots" });
    this.dots.hidden = true;
    this.flash = el("div", { id: "zenith-space-flash" });
    box.append(this.dots, this.flash);
    // Zen tells listeners about a switch once its animation is over; the
    // space's own element is marked active as the switch starts, so that's
    // what's watched (the listener stays for the first drawing).
    this.last = W.activeWorkspace;
    const switched = () => {
      const now = W.activeWorkspace;
      if (!now || now === this.last) return;
      this.last = now;
      this.arrived(W.getWorkspaceFromId(now));
    };
    this.onChange = ({ onInit }) => (onInit ? this.render() : switched());
    W.addChangeListeners(this.onChange);
    const marks = new MutationObserver(switched);
    W.promiseInitialized?.then(() => {
      const strip = W.workspaceElement(W.activeWorkspace)?.parentElement;
      if (strip) marks.observe(strip, { subtree: true, attributeFilter: ["active"] });
    });
    onUnload(() => marks.disconnect());
    const render = () => this.render();
    for (const p of [this.DOTS, this.FLASH]) Services.prefs.addObserver(p, render);
    window.addEventListener("ZenWorkspaceDataChanged", render);
    window.addEventListener("ZenWorkspacesUIUpdate", render);
    onUnload(() => {
      W.removeChangeListeners(this.onChange);
      for (const p of [this.DOTS, this.FLASH]) Services.prefs.removeObserver(p, render);
      window.removeEventListener("ZenWorkspaceDataChanged", render);
      window.removeEventListener("ZenWorkspacesUIUpdate", render);
    });
    W.promiseInitialized?.then(render);
    render();
    window.ZenithSpaces = this; // for tools/checks
  },

  // A space's colour: its container's, when it opens tabs in one (what
  // its tabs are marked with), else its own primary gradient colour.
  colour(space) {
    return this.containerColour(space) ?? this.themeColour(space);
  },

  containerColour(space) {
    const id = space?.containerTabId;
    if (!id) return null;
    try {
      const name = ContextualIdentityService.getPublicIdentityFromId(id)?.color;
      if (!name || name === "toolbar") return null;
      // Firefox's own value for that colour, from its identity-color class.
      this.probe ??= document.documentElement.appendChild(el("span", { id: "zenith-identity-probe", hidden: "true" }));
      this.probe.className = `identity-color-${name}`;
      return getComputedStyle(this.probe).getPropertyValue("--identity-tab-color").trim() || null;
    } catch {
      return null;
    }
  },

  themeColour(space) {
    const colours = space?.theme?.gradientColors ?? [];
    const c = (colours.find(x => x?.isPrimary) ?? colours[0])?.c;
    if (!c) return null;
    return Array.isArray(c) ? `rgb(${c.slice(0, 3).join(" ")})` : String(c);
  },

  get mode() {
    return Services.prefs.getStringPref(this.DOTS, "") || "switch";
  },

  render() {
    const W = window.gZenWorkspaces;
    let spaces = [];
    try {
      spaces = W.getWorkspaces() ?? [];
    } catch {}
    const mode = this.mode;
    this.dots.hidden = mode === "off" || spaces.length < 2 || !W.workspaceEnabled;
    this.dots.setAttribute("mode", mode);
    if (this.dots.hidden) return;
    const active = W.activeWorkspace;
    const row = [];
    for (const space of spaces) {
      const dot = el("span", { class: "zenith-dot" });
      if (space.uuid === active) dot.setAttribute("active", "true");
      const colour = this.colour(space);
      if (colour) dot.style.setProperty("--zth-dot", colour);
      row.push(dot);
    }
    const current = spaces.find(s => s.uuid === active);
    const name = el("span", { class: "zenith-dot-name" });
    name.textContent = current?.name ?? "";
    this.dots.replaceChildren(...row, name);
  },

  arrived(space) {
    this.render();
    if (!this.dots.hidden) {
      this.dots.setAttribute("show", "true");
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.dots.removeAttribute("show"), 1600);
    }
    // A space in a container lights up in the container's colour straight
    // away; otherwise in the colour Zen paints it.
    const container = this.containerColour(space);
    const paint = container ? fn => fn(container) : fn => this.whenPainted(fn, space);
    paint(colour => {
      const active = this.dots.querySelector(".zenith-dot[active]");
      if (colour) active?.style.setProperty("--zth-dot", colour);
      if (!Services.prefs.getBoolPref(this.FLASH, true)) return;
      if (colour) this.flash.style.setProperty("--zth-flash", colour);
      else this.flash.style.removeProperty("--zth-flash");
      this.flash.removeAttribute("go");
      void this.flash.offsetWidth; // play it again
      this.flash.setAttribute("go", "true");
    });
  },

  // The new space's colour once Zen has painted it (it does so a frame or
  // two into the switch), or after a moment if the paint didn't change.
  whenPainted(fn, space) {
    const bg = document.getElementById("zen-browser-background");
    const read = () => this.vivid(WindowPaint.colours(bg?.style.getPropertyValue("--zen-main-browser-background") ?? ""));
    this.painted?.disconnect();
    clearTimeout(this.paintTimer);
    if (!bg) return fn(this.colour(space));
    const before = bg.style.getPropertyValue("--zen-main-browser-background");
    const done = () => {
      this.painted?.disconnect();
      clearTimeout(this.paintTimer);
      fn(read() ?? this.colour(space));
    };
    this.painted = new MutationObserver(() => {
      if (bg.style.getPropertyValue("--zen-main-browser-background") !== before) done();
    });
    this.painted.observe(bg, { attributes: true, attributeFilter: ["style"] });
    this.paintTimer = setTimeout(done, 600);
  },

  // The most colourful of Zen's colours, as a light: its hue, saturated
  // and bright enough to stand out on the page's edge. Greys give nothing.
  vivid(colours) {
    let best = null, chroma = 0;
    for (const [r, g, b] of colours) {
      const c = Math.max(r, g, b) - Math.min(r, g, b);
      if (c > chroma) [best, chroma] = [[r, g, b], c];
    }
    if (!best || chroma < 12) return null;
    const [r, g, b] = best.map(v => v / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const l = (max + min) / 2, s = d / (1 - Math.abs(2 * l - 1));
    return `hsl(${Math.round((h * 60 + 360) % 360)} ${Math.round(Math.max(s, 0.6) * 100)}% ${Math.round(Math.min(Math.max(l, 0.58), 0.7) * 100)}%)`;
  },
};

/* --- More: rare menu items in a submenu --------------------------------------
   The page's and the tab's right-click menus keep what you use; the rest
   (view source, send to device, set as desktop background, ask an AI…)
   moves into a "More" submenu at the end. Nothing is removed, and each item
   still appears only when Firefox would show it. Separators that end up
   doubled or at an edge are hidden. Turning the setting off puts every
   item back where it was. Each item can also be placed by hand (the rice
   picker's Menus and buttons): shown, in More, or off; yours win over the
   list below. */
const MoreMenus = {
  PREF: "zenith.plus.more-menu",
  PLACES: "zenith.internal.menu-items", // { item id: "shown" | "more" | "off" }
  MENUS: {
    contentAreaContextMenu: [
      "context-openlinkincurrent", "context-openlinksmartwindow", "context-previewlink",
      "context-bookmarklink", "context-savelink", "context-stripOnShareLink", "context-sendlinktodevice",
      "context-media-playbackrate", "context-media-loop", "context-media-hidecontrols", "context-media-showcontrols",
      "context-viewvideo", "context-copyvideourl", "context-copyaudiourl", "context-video-saveimage",
      "context-reloadimage", "context-sendimage", "context-sendvideo", "context-sendaudio", "context-viewimageinfo",
      "context-viewimagedesc", "context-setDesktopBackground", "context-savepage", "context-paste-no-formatting",
      "context-print-selection", "context-copy-link-to-highlight", "context-copy-clean-link-to-highlight",
      "context-remove-highlight", "context-use-mini-window", "context-add-engine", "context-searchselect-private",
      "context-ask-chat", "context-create-aitab", "frame", "spell-check-enabled", "spell-add-dictionaries-main",
      "spell-dictionaries", "context-bidi-text-direction-toggle", "context-bidi-page-direction-toggle",
      "context-viewpartialsource-selection", "context-viewsource", "context-inspect-a11y", "context-sendpagetodevice",
      "context-media-eme-learnmore",
    ],
    tabContextMenu: [
      "context_selectAllTabs", "context_bookmarkTab", "context_bookmarkSelectedTabs", "context_askChat",
      "context_askChatSummarize", "context_createAITab", "context_addNote", "context_editNote", "context_sendTabToDevice", "context_shareSelectedTabs", "context_closeDuplicateTabs",
      "context_fullscreenAutohide", "context_fullscreenExit", "context_zen-add-domain-to-routing",
      "context_zen-edit-tab-icon",
    ],
  },

  // Off unless you put them back: AI entries (Zenith has its own), and
  // ones that are almost never used from a menu.
  OFF: new Set(["context-openlinksmartwindow", "context-ask-chat", "context-create-aitab", "context_askChat", "context_askChatSummarize",
                "context_createAITab", "context-media-eme-learnmore", "context-inspect-a11y", "context-setDesktopBackground"]),

  places() {
    try {
      return JSON.parse(Services.prefs.getStringPref(this.PLACES, "") || "{}");
    } catch {
      return {};
    }
  },

  // Where an item goes: yours, else (with More on) off for the few above,
  // More for the rare ones, shown for the rest.
  place(id, rare) {
    const yours = this.places()[id];
    if (yours) return yours;
    if (!Services.prefs.getBoolPref(this.PREF, true)) return "shown";
    return this.OFF.has(id) ? "off" : rare ? "more" : "shown";
  },

  // The rice picker's list: a menu's items, wherever they are now.
  items(menu) {
    const popup = document.getElementById(menu);
    if (!popup) return [];
    const inner = popup.querySelector(":scope > .zenith-more")?.menupopup;
    const rare = new Set(this.MENUS[menu] ?? []);
    return [...popup.children, ...(inner?.children ?? [])]
      .filter(n => n.id && /^(menu|menuitem)$/.test(n.localName) && !n.id.includes("zenith-more") && !n.id.startsWith("context-viewsource-") && n.getAttribute("label"))
      .map(n => ({ id: n.id, label: n.getAttribute("label") || n.label || n.id, rare: rare.has(n.id) }));
  },

  init() {
    window.ZenithMenus = this; // the rice picker
    this.handlers = [];
    for (const [id, items] of Object.entries(this.MENUS)) {
      const popup = document.getElementById(id);
      if (!popup) continue;
      // After Firefox's own handler, which decides what shows this time.
      const fn = e => {
        if (e.target === popup) this.arrange(popup, new Set(items));
      };
      popup.addEventListener("popupshowing", fn);
      this.handlers.push([popup, fn]);
    }
    const watch = () => {
      if (!Services.prefs.getBoolPref(this.PREF, true)) for (const [popup] of this.handlers) this.restore(popup);
    };
    Services.prefs.addObserver(this.PREF, watch);
    onUnload(() => {
      Services.prefs.removeObserver(this.PREF, watch);
      for (const [popup, fn] of this.handlers) popup.removeEventListener("popupshowing", fn);
    });
  },

  shown(node) {
    return !node.hidden && !node.collapsed && getComputedStyle(node).display !== "none";
  },

  arrange(popup, rare) {
    // (From where Firefox has them each time: a choice may have changed.)
    this.restore(popup);
    const where = new Map([...popup.children].filter(n => n.id).map(n => [n.id, this.place(n.id, rare.has(n.id))]));
    for (const n of popup.children) n.toggleAttribute("zenith-menu-off", where.get(n.id) === "off");
    const items = new Set([...where].filter(([, w]) => w === "more").map(([id]) => id));
    if (!items.size) return this.tidy(popup);
    let more = popup.querySelector(":scope > .zenith-more");
    if (!more) {
      more = document.createXULElement("menu");
      more.className = "zenith-more";
      more.id = `${popup.id}-zenith-more`;
      more.setAttribute("label", "More");
      more.append(document.createXULElement("menupopup"));
      popup.append(more);
    }
    const inner = more.menupopup ?? more.firstElementChild;
    // Move listed items over, leaving a hidden marker where each lived.
    let group = 0;
    for (const node of [...popup.children]) {
      if (node.localName === "menuseparator") group++;
      else if (node.id && items.has(node.id)) {
        const home = document.createXULElement("box");
        home.className = "zenith-more-home";
        home.hidden = true;
        home.dataset.item = node.id;
        node.replaceWith(home);
        node.dataset.zenithGroup = group;
        inner.append(node);
      }
    }
    // Inside More: a separator between items that were apart in the menu.
    for (const sep of inner.querySelectorAll(":scope > .zenith-more-sep")) sep.remove();
    let last = null;
    for (const node of [...inner.children]) {
      if (!this.shown(node)) continue;
      if (last !== null && node.dataset.zenithGroup !== last) {
        const sep = document.createXULElement("menuseparator");
        sep.className = "zenith-more-sep";
        node.before(sep);
      }
      last = node.dataset.zenithGroup;
    }
    more.hidden = last === null;
    this.tidy(popup);
  },

  // Hide separators that lead, trail or follow another separator.
  tidy(popup) {
    const nodes = [...popup.children];
    for (const n of nodes) n.removeAttribute("zenith-collapse");
    let before = false, pending = null;
    for (const n of nodes) {
      if (n.localName === "menuseparator") {
        if (!this.shown(n)) continue;
        if (!before || pending) n.setAttribute("zenith-collapse", "true");
        else pending = n;
      } else if (this.shown(n)) {
        before = true;
        pending = null;
      }
    }
    pending?.setAttribute("zenith-collapse", "true");
  },

  restore(popup) {
    const more = popup.querySelector(":scope > .zenith-more");
    if (!more) return;
    for (const home of popup.querySelectorAll(":scope > .zenith-more-home")) {
      const node = document.getElementById(home.dataset.item);
      if (node) home.replaceWith(node);
      else home.remove();
    }
    more.remove();
    for (const n of popup.children) n.removeAttribute("zenith-collapse");
  },
};

/* --- Flash on key switch: the hidden sidebar shows the new tab -------------
   In compact mode, switching tabs from the keyboard (Ctrl+Tab, Ctrl+1–9,
   Ctrl+Page Up/Down…) shows the sidebar for a moment, so you see where you
   landed. */
const KeySwitchFlash = {
  PREF: "zenith.plus.key-switch-flash",

  init() {
    this.at = 0;
    const key = e => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Control" || e.key === "Meta") this.at = performance.now();
    };
    const pointer = () => (this.at = 0);
    const select = () => {
      const compact = window.gZenCompactModeManager;
      if (!Services.prefs.getBoolPref(this.PREF, false) || !compact?.preference) return;
      if (performance.now() - this.at < 1500) compact.flashSidebar(800);
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", key, true);
    window.addEventListener("pointerdown", pointer, true);
    gBrowser.tabContainer.addEventListener("TabSelect", select);
    onUnload(() => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      window.removeEventListener("pointerdown", pointer, true);
      gBrowser.tabContainer.removeEventListener("TabSelect", select);
    });
  },
};

/* --- Background tab ready: a pulse when a tab you're not on has loaded -----
   A tab opened in the background (a middle click, say) finishes loading: the
   page's left edge (the sidebar's side) glows once in the accent colour.
   Not for the tabs Zen restores as it starts. */
const ReadyPulse = {
  PREF: "zenith.plus.ready-pulse",

  init() {
    this.since = performance.now();
    this.edge = el("div", { id: "zenith-ready" });
    document.getElementById("tabbrowser-tabbox").append(this.edge);
    this.listener = {
      onStateChange: (browser, webProgress, request, flags, status) => {
        const NL = Ci.nsIWebProgressListener;
        if (!webProgress.isTopLevel || !(flags & NL.STATE_STOP) || !(flags & NL.STATE_IS_NETWORK)) return;
        if (browser === gBrowser.selectedBrowser || !Components.isSuccessCode(status)) return;
        if (!Services.prefs.getBoolPref(this.PREF, false) || performance.now() - this.since < 8000) return;
        const tab = gBrowser.getTabForBrowser(browser);
        if (!tab || tab.hidden && !tab.pinned) return; // another space's tab
        this.pulse();
      },
    };
    gBrowser.addTabsProgressListener(this.listener);
    onUnload(() => gBrowser.removeTabsProgressListener(this.listener));
    window.ZenithReady = this; // for tools/checks
  },

  pulse() {
    this.edge.removeAttribute("go");
    void this.edge.offsetWidth;
    this.edge.setAttribute("go", "true");
  },
};

/* --- The sidebar's real width, for "push the page" ------------------------
   With Revealed sidebar on Push, the page moves aside by exactly as much as
   the sidebar covers when it slides out (its width plus its gap), wherever
   Zen puts it and however wide you've made it. */
/* --- Zenith's keys in about:keyboard ----------------------------------------
   Zen 1.24 moved its shortcuts to Firefox's Keyboard shortcuts
   (about:keyboard), where each key is a <key> element and a change is kept
   in customKeys.json by Firefox's CustomKeys. Zenith's keys join it, in
   groups of their own ("Zenith", "Zenith: tiles"…), to change, clear or
   reset there:
   - Zenith's own keys (the switcher, Peek, focus mode…) are <key> elements,
     changed there like Firefox's.
   - The Shell's keys go by where a key is (Alt+; on any layout) and stay
     Zenith's to press. Each has a stand-in <key> (disabled) that the page
     lists and changes: a change there becomes the Shell's binding
     (zenith.shell.bindings, which Settings › Tiling and keys and the rice
     file also write), and a binding changed there shows on the page. On
     start the binding wins: the rice file may have changed it.
   A feature switched off disables its command, so its key does nothing. */
const ZenithKeys = {
  // Zenith's own keys: the <key> id · label · the setting that switches it off · its command
  OWN: [
    ["zenith-switcher-key", "Switcher", "zenith.plus.switcher", "zenith-switcher-command"],
    ["zenith-peek-key", "Peek", "zenith.peek.enabled", "zenith-peek-command"],
    ["zenith-focus-key", "Focus mode", "zenith.plus.focus-key", "zenith-focus-command"],
    ["zenith-tabs-key", "Tab manager", "zenith.plus.tab-manager", "zenith-tabs-command"],
    ["zenith-live-key", "Settings over the page", null, "zenith-live-command"],
    ["zenith-float-key", "Float a tab", "zenith.plus.float-tab", "zenith-float-command"],
    ["zenith-split-solo-key", "The tile you're on fills the split, and back", null, "zenith-split-solo-command"],
  ],
  // The Shell's groups, as about:keyboard titles them.
  GROUPS: { Zenith: "Zenith", Tiles: "Zenith: tiles", Tabs: "Zenith: tabs", Spaces: "Zenith: spaces", Pages: "Zenith: pages" },
  STANDIN: "zenith-shell-key-",
  MAC: Services.appinfo.OS === "Darwin",

  init() {
    window.ZenithKeys = this; // the settings page, KeySheet, and tools/checks
    // about:keyboard's search finds keys too, and shows conflicts.
    BarLoader.page("keyboard-page.sys.mjs").then(url => {
      try {
        ChromeUtils.registerWindowActor("ZenithKeyboard", { parent: { esModuleURI: url }, child: { esModuleURI: url, events: { pageshow: {} } },
          matches: ["about:keyboard*"], includeChrome: true });
      } catch (e) {
        if (e.name !== "NotSupportedError") console.error("[Zenith] about:keyboard", e); // (another window registered it)
      }
    }, () => {});
    this.CK = ChromeUtils.importESModule("moz-src:///browser/components/customkeys/CustomKeys.sys.mjs").CustomKeys;
    this.SU = ChromeUtils.importESModule("resource://gre/modules/ShortcutUtils.sys.mjs").ShortcutUtils;
    this.patchPage();
    // Zenith's keysets go in the body, where CustomKeys watches for them
    // (it applies a change to a keyset as it arrives); Zenith's scripts
    // start one by one, each adding its keys at the top of the window.
    const move = () => {
      for (const set of document.documentElement.querySelectorAll(":scope > keyset[id^='zenith-']")) document.body.append(set);
    };
    move();
    this.standIns();
    this.watcher = new MutationObserver(list => {
      move();
      // (A key changed in about:keyboard: CustomKeys re-adds its keyset.)
      if (list.some(m => [...m.addedNodes].includes(this.set))) this.adoptSoon();
    });
    this.watcher.observe(document.documentElement, { childList: true });
    this.watcher.observe(document.body, { childList: true });
    const enable = () => this.enable();
    const mirror = () => this.ready && this.mirror();
    const prefs = [...new Set(this.OWN.map(k => k[2]).filter(Boolean))];
    for (const p of prefs) Services.prefs.addObserver(p, enable);
    Services.prefs.addObserver(SHELL.BINDINGS, mirror);
    onUnload(() => {
      this.watcher.disconnect();
      for (const p of prefs) Services.prefs.removeObserver(p, enable);
      Services.prefs.removeObserver(SHELL.BINDINGS, mirror);
    });
    enable();
    // (CustomKeys reads its file as the window opens; once it has, the
    // Shell's bindings go to it.)
    let tries = 0;
    const start = () => {
      try {
        this.mirror();
        this.ready = true;
        this.settle();
      } catch (e) {
        if (++tries < 20) setTimeout(start, 500);
        else console.error("[Zenith] keys in about:keyboard", e);
      }
    };
    (window.delayedStartupPromise ?? Promise.resolve()).then(() => setTimeout(start, 0));
  },

  // Zen 1.25's keys that land on the Shell's own: Little Zen's Alt+L (a
  // system-wide key: it took Alt+L, the Shell's way right, from every Zen
  // window too) and the Library's Alt+Shift+L (the Shell moves a tile right
  // with it, so Zen's never came). Once each, while Zen's key is still its
  // own and the Shell's is on: Zen's moves to a free key (about:keyboard
  // changes it back, and lists both under Conflicts if it does).
  MOVES: [
    ["zen-new-little-window", "focus-right", "Alt+KeyL", { modifiers: "alt,shift", key: "N" }, "Little Zen", "Alt+Shift+N"],
    ["zen-library-toggle", "move-right", "Alt+Shift+KeyL", { modifiers: "alt,shift", key: "O" }, "Zen's Library", "Alt+Shift+O"],
  ],

  settle() {
    const P = Services.prefs, DONE = "zenith.internal.zen-keys-moved", done = new Set(P.getStringPref(DONE, "").split(",").filter(Boolean));
    if (!P.getBoolPref("zenith.shell.keys", true)) return;
    ShellKeys.read();
    for (const [id, shell, combo, to, name, pretty] of this.MOVES) {
      const key = document.getElementById(id);
      if (!key || done.has(id) || ShellKeys.combos.get(shell) !== combo || this.fromAttrs(key) !== combo || this.CK.getDefaultKey(id)) continue;
      done.add(id);
      P.setStringPref(DONE, [...done].join(","));
      this.CK.changeKey(id, to);
      console.info(`[Zenith] ${name}'s key is now ${pretty} (${ShellKeys.pretty(combo)} is the Shell's)`);
    }
    // (0.18.7 moved Little Zen to Alt+Shift+Space, which Windows keeps for
    // the window menu: now Alt+Shift+N, if it's still there.)
    const little = document.getElementById("zen-new-little-window");
    if (little && !done.has("little-188") && little.getAttribute("key") === " " && /alt/.test(little.getAttribute("modifiers") ?? "") && /shift/.test(little.getAttribute("modifiers") ?? "")) {
      done.add("little-188");
      P.setStringPref(DONE, [...done].join(","));
      this.CK.changeKey("zen-new-little-window", { modifiers: "alt,shift", key: "N" });
      console.info("[Zenith] Little Zen's key is now Alt+Shift+N");
    }
  },

  // about:keyboard asks Zen for its groups; Zenith's join them. (The module
  // is shared by every window: the window the page is in answers; Zen's own
  // settings window has no page: the last browser window answers.)
  patchPage() {
    let M;
    try {
      M = ChromeUtils.importESModule("resource:///modules/zen/kbs/ZenKeyboardShortcuts.sys.mjs").ZenKeyboardShortcuts;
    } catch {
      return;
    }
    if (!M?.addKeys || M.zenithAddKeys) return;
    const orig = (M.zenithAddKeys = M.addKeys);
    M.addKeys = async function (actor, keys) {
      const out = await orig.call(this, actor, keys);
      try {
        (actor.browsingContext?.topChromeWindow?.ZenithKeys ?? Services.wm.getMostRecentWindow("navigator:browser")?.ZenithKeys)?.list(actor, out);
      } catch (e) {
        console.error("[Zenith] keys in about:keyboard", e);
      }
      return out;
    };
  },

  list(actor, keys) {
    const add = (group, id, title) => {
      const data = actor.getKeyData(id);
      if (!data) return;
      data.title = title;
      (keys[group] ??= {})[id] = data;
    };
    for (const [id, label] of this.OWN) add(this.GROUPS.Zenith, id, label);
    for (const [name, , label, group] of ShellKeys.LIST) add(this.GROUPS[group] ?? this.GROUPS.Zenith, this.STANDIN + name, label);
    return keys;
  },

  // One stand-in <key> per Shell key, never pressed (disabled): the page
  // shows and changes it.
  standIns() {
    this.set = document.createXULElement("keyset");
    this.set.id = "zenith-shell-keys";
    for (const [name, combo] of ShellKeys.LIST) {
      const key = document.createXULElement("key");
      key.id = this.STANDIN + name;
      key.setAttribute("disabled", "true");
      for (const [attr, value] of Object.entries(this.toAttrs(combo))) key.setAttribute(attr, value);
      this.set.append(key);
    }
    document.body.append(this.set);
  },

  // "Alt+Shift+KeyY" ⇄ { modifiers: "alt,shift", key: "Y" } (or keycode).
  CHARS: { Semicolon: ";", Backquote: "`", Minus: "-", Equal: "=", Slash: "/", Backslash: "\\", BracketLeft: "[", BracketRight: "]",
           Quote: "'", Comma: ",", Period: ".", Space: " " },
  SHIFTED: { "!": "Digit1", "@": "Digit2", "#": "Digit3", $: "Digit4", "%": "Digit5", "^": "Digit6", "&": "Digit7", "*": "Digit8",
             "(": "Digit9", ")": "Digit0", ":": "Semicolon", "~": "Backquote", _: "Minus", "+": "Equal", "?": "Slash", "|": "Backslash",
             "{": "BracketLeft", "}": "BracketRight", '"': "Quote", "<": "Comma", ">": "Period" },
  CODES: { Enter: "VK_RETURN", Tab: "VK_TAB", Escape: "VK_ESCAPE", Backspace: "VK_BACK", Delete: "VK_DELETE", Insert: "VK_INSERT",
           Home: "VK_HOME", End: "VK_END", PageUp: "VK_PAGE_UP", PageDown: "VK_PAGE_DOWN", ArrowLeft: "VK_LEFT", ArrowRight: "VK_RIGHT",
           ArrowUp: "VK_UP", ArrowDown: "VK_DOWN" },

  toAttrs(combo) {
    if (!combo) return {};
    const parts = combo.split("+"), code = parts.pop();
    const MODS = { Ctrl: this.MAC ? "control" : "accel", Alt: "alt", Shift: "shift", Meta: this.MAC ? "accel" : "meta" };
    const out = { modifiers: parts.map(p => MODS[p]).filter(Boolean).sort().join(",") };
    if (/^Key[A-Z]$/.test(code)) out.key = code.slice(3);
    else if (/^(Digit|Numpad)\d$/.test(code)) out.key = code.slice(-1);
    else if (this.CHARS[code]) out.key = this.CHARS[code];
    else if (this.CODES[code]) out.keycode = this.CODES[code];
    else if (/^F\d{1,2}$/.test(code)) out.keycode = `VK_${code}`;
    else if (code.startsWith("Char:")) out.key = code.slice(5);
    else out.key = code;
    if (!out.modifiers) delete out.modifiers;
    return out;
  },

  fromAttrs(key) {
    const k = key.getAttribute("key"), kc = key.getAttribute("keycode");
    if (!k && !kc) return "";
    const MODS = { accel: this.MAC ? "Meta" : "Ctrl", control: "Ctrl", alt: "Alt", shift: "Shift", meta: "Meta" };
    const mods = new Set((key.getAttribute("modifiers") ?? "").split(/[\s,]+/).map(m => MODS[m]).filter(Boolean));
    let code;
    if (kc) {
      code = Object.keys(this.CODES).find(c => this.CODES[c] === kc) ?? (/^VK_F\d{1,2}$/.test(kc) ? kc.slice(3) : kc.replace(/^VK_/, ""));
    } else {
      const up = k.toUpperCase();
      if (/^[A-Z]$/.test(up)) code = `Key${up}`;
      else if (/^\d$/.test(up)) code = `Digit${up}`;
      else if (this.SHIFTED[k]) {
        code = this.SHIFTED[k];
        mods.add("Shift");
      } else code = Object.keys(this.CHARS).find(c => this.CHARS[c] === k) ?? `Char:${up}`;
    }
    return [...["Ctrl", "Alt", "Shift", "Meta"].filter(m => mods.has(m)), code].join("+");
  },

  same(key, attrs) {
    return ["modifiers", "key", "keycode"].every(a => (key.getAttribute(a) || "") === (attrs[a] || ""));
  },

  // The Shell's bindings → about:keyboard.
  mirror() {
    ShellKeys.read();
    for (const [name, def] of ShellKeys.LIST) {
      const id = this.STANDIN + name, key = document.getElementById(id);
      if (!key) continue;
      const want = ShellKeys.combos.get(name) ?? def, custom = !!this.CK.getDefaultKey(id);
      if (want === def) {
        if (custom) this.CK.resetKey(id);
        continue;
      }
      const attrs = this.toAttrs(want);
      if (!custom || !this.same(key, attrs)) this.CK.changeKey(id, attrs);
    }
  },

  adoptSoon() {
    if (this.adopting || !this.ready) return;
    this.adopting = true;
    setTimeout(() => {
      this.adopting = false;
      this.adopt();
    }, 0);
  },

  // about:keyboard → the Shell's bindings (only what differs from Zenith's).
  adopt() {
    const changed = new Map();
    for (const [name, def] of ShellKeys.LIST) {
      const id = this.STANDIN + name, key = document.getElementById(id);
      if (!key || !this.CK.getDefaultKey(id)) continue;
      const combo = this.fromAttrs(key);
      if (combo !== def) changed.set(name, combo);
    }
    const now = new Map(Services.prefs.getStringPref(SHELL.BINDINGS, "").split(",").map(x => x.trim()).filter(x => x.includes("="))
      .map(x => [x.slice(0, x.indexOf("=")).trim(), x.slice(x.indexOf("=") + 1).trim()]));
    const same = now.size === changed.size && [...changed].every(([n, c]) => now.get(n) === c);
    if (!same) Services.prefs.setStringPref(SHELL.BINDINGS, [...changed].map(([n, c]) => `${n}=${c}`).join(", "));
  },

  // What a key is set to, as about:keyboard shows it ("" without one).
  shown(id) {
    const key = document.getElementById(id);
    return key && (key.hasAttribute("key") || key.hasAttribute("keycode")) ? this.SU.prettifyShortcut(key) : "";
  },

  // A feature that's off: its command (and so its key) does nothing.
  enable() {
    for (const [, , pref, command] of this.OWN) {
      if (!pref) continue;
      document.getElementById(command)?.toggleAttribute("disabled", !Services.prefs.getBoolPref(pref, true));
    }
  },
};

/* --- Float a tab (Alt+Shift+F) --------------------------------------------------
   The tab you're on (or the one you right-click › Float this tab) moves into
   a small window of its own, its page carrying on as it was (nothing
   reloads). The window has the focus once it opens, so Alt+Shift+F again
   puts the tab back. It stays on top (Tools › Float a tab › Stays above):
     zen  above its Zen window only, not other apps (the default); it closes
          with that window (Ctrl+Shift+T brings it back floating, or the next start does);
     all  above every app (a call or a stream while you work elsewhere).
   Its bar: the page's title (click it, or Ctrl+L, Alt+D or F4, to type
   another address), a pin (pinned, the bar stays above the page; unpinned,
   it slides down when the pointer comes into the window or to its top
   edge), back into the window, minimise (above every app), and
   close (Ctrl+Shift+T brings it back,
   floating). Drag the bar to move it (it settles against an edge it's let
   go near; double-click for its corner). A floating tab is kept with the
   session: as Zen quits it goes back into its window, marked, and floats
   again as Zen starts. */
const FloatTab = {
  PREF: "zenith.plus.float-tab",
  ABOVE: "zenith.plus.float-above", // zen · all
  PINNED: "zenith.internal.float.bar-pinned",
  MARK: "zenithFloat", // a tab to float again once it's back (session)
  KEPT: "zenith.internal.float.kept", // floats kept as Zen closed its last window: [{ state, essential }]
  GAP: 16,
  NEAR: 48,

  get above() {
    return Services.prefs.getStringPref(this.ABOVE, "zen") === "all" ? "all" : "zen";
  },

  init() {
    const commandset = document.createXULElement("commandset");
    const command = document.createXULElement("command");
    command.id = "zenith-float-command";
    command.addEventListener("command", () => this.toggle());
    commandset.append(command);
    const keyset = document.createXULElement("keyset");
    const key = document.createXULElement("key");
    key.id = "zenith-float-key";
    key.setAttribute("modifiers", "alt,shift");
    key.setAttribute("key", "F");
    key.setAttribute("reserved", "true");
    key.setAttribute("command", command.id);
    keyset.append(key);
    root.append(commandset, keyset);
    this.menu();
    const watch = () => {
      const on = Services.prefs.getBoolPref(this.PREF, true);
      key.toggleAttribute("disabled", !on);
      if (this.item) this.item.hidden = !on;
    };
    Services.prefs.addObserver(this.PREF, watch);
    onUnload(() => Services.prefs.removeObserver(this.PREF, watch));
    watch();
    if (window.zenithFloatFrom) this.asWindow();
    else this.asHome();
    window.ZenithFloat = this; // for tools/checks
  },

  // The tab's right-click menu, beside Pin, Unload and Duplicate: Float
  // this tab (or, in a float window, Put back in the window).
  menu() {
    const menu = document.getElementById("tabContextMenu");
    if (!menu) return;
    const item = (this.item = document.createXULElement("menuitem"));
    item.id = "zenith-float-tab";
    item.setAttribute("key", "zenith-float-key");
    const after = document.getElementById("context_duplicateTabs") ?? document.getElementById("context_duplicateTab");
    if (after) after.after(item);
    else menu.append(item);
    menu.addEventListener("popupshowing", e => {
      if (e.target !== menu) return;
      const tab = window.TabContextMenu?.contextTab;
      item.setAttribute("label", window.zenithFloatFrom ? "Put back in the window" : "Float this tab");
      item.disabled = !tab || tab.hasAttribute("zen-empty-tab") || (tab.hasAttribute("zen-essential") && !window.zenithFloatFrom);
    });
    item.addEventListener("command", () => {
      const tab = window.TabContextMenu?.contextTab;
      if (window.zenithFloatFrom) this.back(tab);
      else this.float(tab);
    });
  },

  toggle() {
    if (window.zenithFloatFrom) return this.back();
    return this.float(gBrowser.selectedTab);
  },

  // The tab itself when a glance is open in it (the glance closed first).
  own(tab = gBrowser.selectedTab) {
    const parent = window.gZenGlanceManager?.getTabOrGlanceParent?.(tab) ?? tab;
    if (parent !== tab) {
      try {
        window.gZenGlanceManager.quickCloseGlance?.();
      } catch {}
    }
    return parent;
  },

  floating(tab) {
    return !!tab && !tab.hasAttribute("zen-empty-tab");
  },

  /* In a main window */

  // Tabs marked to float again (closed from a float, or brought home as Zen
  // quit or their window closed) float once they're back; above Zen, its
  // floats come home with this window as it closes.
  asHome() {
    const restoring = e => {
      const tab = e.target;
      if (!SessionStore.getCustomTabValue(tab, this.MARK)) return;
      SessionStore.promiseAllWindowsRestored.then(() => setTimeout(() => {
        if (tab.isConnected && Services.prefs.getBoolPref(this.PREF, true)) this.float(tab, { focus: Services.focus.activeWindow === window });
      }, 400));
    };
    gBrowser.tabContainer.addEventListener("SSTabRestoring", restoring);
    // As Zen starts: marked tabs come back asleep, which says nothing; they
    // float once the session is back. So do the floats kept as Zen closed
    // its last window.
    SessionStore.promiseAllWindowsRestored.then(() => setTimeout(() => {
      if (!Services.prefs.getBoolPref(this.PREF, true)) return;
      if (Services.prefs.prefHasUserValue(this.KEPT) && Services.wm.getMostRecentWindow("navigator:browser") === window) {
        let kept = [];
        try {
          kept = JSON.parse(Services.prefs.getStringPref(this.KEPT, "[]"));
        } catch {}
        Services.prefs.clearUserPref(this.KEPT);
        for (const { state, essential } of kept) {
          // (The session may have brought it back as a plain sleeping tab.)
          let url = null;
          try {
            const st = typeof state === "string" ? JSON.parse(state) : state;
            url = st?.entries?.at((st.index ?? st.entries.length) - 1)?.url ?? null;
          } catch {}
          const twin = gBrowser.tabs.find(t => t.hasAttribute("pending") && !SessionStore.getCustomTabValue(t, this.MARK) &&
                                              (SessionStore.getLazyTabValue(t, "url") || t.linkedBrowser?.currentURI?.spec) === url);
          if (twin) gBrowser.removeTab(twin, { animate: false });
          // (Opened afresh at its page: a restored sleeping tab can't be
          // woken here without taking the selection.)
          if (!url) continue;
          const tab = gBrowser.addTrustedTab(url, { inBackground: true });
          if (essential) SessionStore.setCustomTabValue(tab, this.MARK, "essential");
          setTimeout(() => this.float(tab, { focus: false }), 1200);
        }
      }
      for (const tab of gBrowser.tabs) {
        if (!tab.isConnected || !SessionStore.getCustomTabValue(tab, this.MARK)) continue;
        this.float(tab, { focus: false });
      }
    }, 800));
    // This window closing: its floats above Zen close with it. Their tabs
    // go to another Zen window's recently closed tabs (Ctrl+Shift+T there
    // floats them again: Zen keeps no closed windows to bring back), or,
    // with no other window (Zen is quitting), home, to float again next time.
    const closing = () => {
      window.zenithClosing = true;
      const other = [...Services.wm.getEnumerator("navigator:browser")].reverse()
        .find(w => w !== window && !w.zenithFloatFrom && !w.closed && !w.closing);
      // (The last window: Zen is closing; each float's kept state brings
      // it back at the next start.)
      if (!other) return;
      for (const win of Services.wm.getEnumerator("navigator:browser")) {
        if (win.zenithFloatFrom !== window || win.closed || win.ZenithFloat?.mode !== "zen") continue;
        const moved = win.ZenithFloat.comeHome(other);
        if (moved) other.gBrowser.removeTab(moved, { animate: false });
      }
    };
    window.addEventListener("SSWindowClosing", closing);
    onUnload(() => {
      gBrowser.tabContainer.removeEventListener("SSTabRestoring", restoring);
      window.removeEventListener("SSWindowClosing", closing);
    });
  },

  float(tab, { focus = true } = {}) {
    tab = tab && this.own(tab);
    if (!this.floating(tab)) return null;
    // Your only tab: a new one keeps this window (Firefox closes a window
    // whose last tab leaves, and Zen's empty tab doesn't count).
    if (!gBrowser.tabs.some(t => t !== tab && !t.closing && !t.hasAttribute("zen-empty-tab"))) {
      gBrowser.addTrustedTab(window.BROWSER_NEW_TAB_URL || "about:newtab", { inBackground: true });
    }
    // Asleep (as it comes back at start): woken first, the way Firefox wakes
    // a tab, by selecting it, so the window gets the page and not a blank;
    // then the tab you were on is selected again.
    if (!tab.linkedPanel || tab.hasAttribute("pending")) {
      const was = gBrowser.selectedTab;
      const woke = new Promise(resolve => {
        tab.addEventListener("SSTabRestored", resolve, { once: true });
        setTimeout(resolve, 5000);
      });
      gBrowser.selectedTab = tab;
      return woke.then(() => {
        if (!tab.isConnected) return null;
        const win = this.float(tab, { focus });
        if (was?.isConnected && was !== tab) gBrowser.selectedTab = was;
        return win;
      });
    }
    // In a split: back into it when it comes back (its partners, its place).
    const split = tab.group?.hasAttribute?.("split-view-group") ? tab.group : null;
    const splitInfo = split ? { partners: split.tabs.filter(t => t !== tab), index: split.tabs.indexOf(tab) } : null;
    // An essential floats too, and is an essential again when it's back.
    const essential = tab.hasAttribute("zen-essential") || SessionStore.getCustomTabValue(tab, this.MARK) === "essential";
    SessionStore.deleteCustomTabValue(tab, this.MARK);
    const { w, h, x, y } = this.box(), mode = this.above;
    // Above Zen: a window owned by this one (the system keeps it above this
    // window only, minimises it with it, and closes it with it).
    const features = { popup: "yes", resizable: "yes", outerWidth: w, outerHeight: h, left: x, top: y,
                       ...(mode === "zen" ? { dependent: "yes" } : { alwaysontop: "yes" }) };
    // Zen's own pages (Settings, the tab manager, the start page) run in the
    // browser itself and come out blank when moved: they open there afresh.
    let win;
    if (!tab.linkedBrowser?.isRemoteBrowser) {
      const url = tab.linkedBrowser?.currentURI?.spec ?? "about:blank";
      win = window.openDialog(AppConstants.BROWSER_CHROME_URL, "_blank",
                              "chrome,dialog=no,all," + Object.entries(features).map(([k, v]) => `${k}=${v}`).join(","), url);
      win?.addEventListener("load", () => gBrowser.removeTab(tab, { animate: false }), { once: true });
    } else {
      win = gBrowser.replaceTabWithWindow(tab, features);
    }
    if (!win) return null;
    // Only this tab: with Zen's window sync a new window would otherwise
    // take every tab (and leave this window empty).
    win._zenStartupSyncFlag = "unsynced";
    win.zenithFloatFrom = window;
    win.zenithFloatMode = mode;
    win.zenithFloatEssential = essential;
    win.zenithFloatSplit = splitInfo;
    if (focus) win.addEventListener("load", () => win.setTimeout(() => win.focus(), 0), { once: true });
    return win;
  },

  // The float window's size on this screen (half the width on small
  // screens, 40%, a third on big ones; 16:10) in the bottom right corner.
  box() {
    const s = screen, wide = s.availWidth;
    const w = Math.round(wide * (wide <= 1400 ? 0.42 : wide < 2200 ? 0.34 : 0.28));
    const h = Math.round(w * 0.625);
    return { w, h, x: s.availLeft + s.availWidth - w - this.GAP, y: s.availTop + s.availHeight - h - this.GAP };
  },

  /* In the float window itself */

  asWindow() {
    this.mode = window.zenithFloatMode ?? this.above;
    root.setAttribute("zenith-float", this.mode);
    if (this.mode === "all") {
      try {
        window.docShell.treeOwner.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIAppWindow).zLevel = Ci.nsIAppWindow.highestZ;
      } catch {}
    }
    this.buildBar();
    const pinned = () => root.toggleAttribute("zenith-float-pinned", Services.prefs.getBoolPref(this.PINNED, true));
    Services.prefs.addObserver(this.PINNED, pinned);
    onUnload(() => Services.prefs.removeObserver(this.PINNED, pinned));
    pinned();
    // Ctrl+L, Alt+D, F4: type an address (the window has no address bar).
    window.addEventListener("keydown", e => {
      const k = e.key.toLowerCase();
      if (!((e.ctrlKey && !e.altKey && !e.shiftKey && k === "l") || (e.altKey && !e.ctrlKey && !e.shiftKey && k === "d") || (e.key === "F4" && !e.altKey && !e.ctrlKey))) return;
      e.preventDefault();
      e.stopPropagation();
      this.edit();
    }, true);
    // Ctrl+W, or the window closing any other way: the tab closes in the
    // main window, so Ctrl+Shift+T there brings it back (floating).
    document.getElementById("cmd_close")?.addEventListener("command", e => {
      e.stopImmediatePropagation();
      this.closeFromWindow();
    }, true);
    window.addEventListener("close", e => {
      if (this.closing) return;
      e.preventDefault();
      this.closeFromWindow();
    });
    // Its tab as it is, kept up to date while it floats: if Zen closes
    // without taking it home (its last window closed), it floats again at
    // the next start. Put back or closed, it's forgotten.
    this.keepId = `${Date.now()}-${Math.random()}`;
    const keep = () => {
      clearTimeout(this.keepTimer);
      this.keepTimer = setTimeout(() => this.keep(), 500);
    };
    gBrowser.addTabsProgressListener({ onLocationChange: keep });
    keep();
    // Zen quitting: the tab goes home first, marked, so it floats again
    // when Zen starts.
    const quitting = () => !this.closing && this.comeHome();
    Services.obs.addObserver(quitting, "quit-application-requested");
    onUnload(() => Services.obs.removeObserver(quitting, "quit-application-requested"));
    requestAnimationFrame(() => {
      this.place();
      // Sent to the scratchpad (Zenith Shell): put away once it's in place
      // (place() moves it a frame later).
      if (window.zenithScratchpad) setTimeout(() => Scratchpad.show(window, false), 200);
    });
  },

  buildBar() {
    const holder = document.getElementById("zen-appcontent-wrapper") ?? document.body;
    const bar = (this.bar = el("div", { class: "zenith-float-bar" }));
    const title = (this.title = el("span", { class: "zenith-float-title", title: "Type an address (Ctrl+L)" }));
    const button = (kind, tip, fn) => {
      const b = el("button", { class: "zenith-float-button", kind, title: tip });
      b.addEventListener("click", e => {
        e.stopPropagation();
        fn();
      });
      return b;
    };
    const pin = button("pin", "", () => Services.prefs.setBoolPref(this.PINNED, !Services.prefs.getBoolPref(this.PINNED, true)));
    const tipPin = () => pin.setAttribute("title", Services.prefs.getBoolPref(this.PINNED, true) ? "Unpin the bar: it shows when the pointer comes in" : "Pin the bar above the page");
    Services.prefs.addObserver(this.PINNED, tipPin);
    onUnload(() => Services.prefs.removeObserver(this.PINNED, tipPin));
    tipPin();
    bar.append(title, pin,
      button("back", "Put back in the window (Alt+Shift+F)", () => this.back()),
      ...(this.mode === "all" ? [button("minimise", "Minimise", () => window.minimize())] : []),
      button("close", "Close the tab (Ctrl+Shift+T brings it back)", () => this.closeFromWindow()));
    // (Unpinned: a strip along the top edge to bring it down.)
    const edge = el("div", { class: "zenith-float-edge" });
    holder.append(edge, bar);
    const name = () => {
      if (!bar.hasAttribute("editing")) title.textContent = gBrowser.selectedTab?.label ?? "";
    };
    gBrowser.tabContainer.addEventListener("TabAttrModified", name);
    name();
    // Unpinned, the bar comes down for a moment when the pointer comes into
    // the window, and while it's on the top edge or the bar.
    const peek = ms => {
      root.setAttribute("zenith-float-peek", "true");
      clearTimeout(this.peekTimer);
      this.peekTimer = setTimeout(() => !bar.matches(":hover") && root.removeAttribute("zenith-float-peek"), ms);
    };
    edge.addEventListener("mouseenter", () => peek(1200));
    bar.addEventListener("mouseleave", () => peek(400));
    document.addEventListener("mouseover", e => !e.relatedTarget && peek(1500));
    this.draggable(bar, () => [window.screenX, window.screenY],
      ([x0, y0], dx, dy) => window.moveTo(Math.round(x0 + dx), Math.round(y0 + dy)),
      moved => {
        if (!moved) return;
        const s = screen;
        const [x, y] = this.settle(window.screenX, window.screenY, window.outerWidth, window.outerHeight,
                                   s.availLeft, s.availTop, s.availLeft + s.availWidth, s.availTop + s.availHeight);
        window.moveTo(x, y);
      },
      target => target === title && this.edit());
    bar.addEventListener("dblclick", e => !e.target.closest("button, input") && this.place());
  },

  // Dragging the bar moves the float: move(from, dx, dy); done(moved) once
  // let go; clicked(target) if it was let go where it was pressed.
  draggable(bar, start, move, done, clicked) {
    bar.addEventListener("pointerdown", e => {
      if (e.button !== 0 || e.target.closest("button, input")) return;
      e.preventDefault();
      const from = start(), sx = e.screenX, sy = e.screenY, target = e.target;
      let moved = false;
      bar.setPointerCapture(e.pointerId);
      const onMove = m => {
        if (!moved && Math.abs(m.screenX - sx) + Math.abs(m.screenY - sy) < 4) return;
        moved = true;
        bar.setAttribute("moving", "true");
        move(from, m.screenX - sx, m.screenY - sy);
      };
      const up = () => {
        bar.removeEventListener("pointermove", onMove);
        bar.removeEventListener("lostpointercapture", up);
        bar.removeAttribute("moving");
        done(moved);
        if (!moved) clicked(target);
      };
      bar.addEventListener("pointermove", onMove);
      bar.addEventListener("lostpointercapture", up, { once: true });
    });
  },

  // Near an edge: against it, a small gap away; at least part of it stays
  // within reach.
  settle(x, y, w, h, L, T, R, B) {
    if (x - L < this.NEAR) x = L + this.GAP;
    else if (R - (x + w) < this.NEAR) x = R - w - this.GAP;
    if (y - T < this.NEAR) y = T + this.GAP;
    else if (B - (y + h) < this.NEAR) y = B - h - this.GAP;
    return [Math.min(Math.max(x, L - w + 80), R - 80), Math.min(Math.max(y, T), B - 40)];
  },

  // (Zen keeps windows fairly tall unless told otherwise: placed by the
  // size it got.)
  place() {
    const { w, h } = this.box(), s = screen;
    window.resizeTo(w, h);
    requestAnimationFrame(() => window.moveTo(s.availLeft + s.availWidth - window.outerWidth - this.GAP,
                                              Math.max(s.availTop, s.availTop + s.availHeight - window.outerHeight - this.GAP)));
  },

  // The title becomes an address field: Enter goes there (an address, or a
  // search with your engine), Escape or clicking away leaves it be.
  edit() {
    const bar = this.bar;
    if (!bar || bar.hasAttribute("editing")) return bar?.querySelector("input")?.select();
    bar.setAttribute("editing", "true");
    const input = el("input", { class: "zenith-float-address", type: "text", spellcheck: "false" });
    input.value = gBrowser.selectedBrowser.currentURI?.displaySpec ?? "";
    this.title.after(input);
    const finish = go => {
      if (!input.isConnected) return;
      const text = input.value.trim();
      input.remove();
      bar.removeAttribute("editing");
      this.title.textContent = gBrowser.selectedTab?.label ?? "";
      if (!go || !text) return gBrowser.selectedBrowser.focus();
      let flags = Ci.nsIURIFixup.FIXUP_FLAG_ALLOW_KEYWORD_LOOKUP | Ci.nsIURIFixup.FIXUP_FLAG_FIX_SCHEME_TYPOS;
      if (ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs").PrivateBrowsingUtils.isWindowPrivate(window)) flags |= Ci.nsIURIFixup.FIXUP_FLAG_PRIVATE_CONTEXT;
      try {
        const uri = Services.uriFixup.getFixupURIInfo(text, flags).preferredURI;
        if (uri) gBrowser.selectedBrowser.loadURI(uri, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
      } catch (e) {
        console.error("[Zenith] float address", e);
      }
      gBrowser.selectedBrowser.focus();
    };
    input.addEventListener("keydown", e => {
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    input.addEventListener("blur", () => finish(false));
    input.focus();
    input.select();
  },

  // The window it came from (else the last browser window); none while
  // that's closing (its floats go with it, kept for the next start).
  home() {
    const closing = w => !w || w.closed || w.zenithClosing || w.gBrowser?._windowIsClosing;
    let home = window.zenithFloatFrom;
    if (closing(home) && home && !home.closed) return null;
    if (!home || home.closed) home = [...Services.wm.getEnumerator("navigator:browser")].reverse().find(w => w !== window && !w.zenithFloatFrom && !w.closed);
    return home ?? null;
  },

  // Back to the window it came from (or the last browser window), selected.
  keep(forget = false) {
    let kept = [];
    try {
      kept = JSON.parse(Services.prefs.getStringPref(FloatTab.KEPT, "[]")).filter(k => k.id !== this.keepId);
    } catch {}
    const tab = !forget && !this.closing && gBrowser.selectedTab;
    if (tab && !PrivateBrowsingUtilsOf(window)) {
      try {
        kept.push({ id: this.keepId, state: SessionStore.getTabState(tab), essential: !!window.zenithFloatEssential });
      } catch {}
    }
    if (kept.length) Services.prefs.setStringPref(FloatTab.KEPT, JSON.stringify(kept));
    else Services.prefs.clearUserPref(FloatTab.KEPT);
  },

  // Into the home window: moved (nothing reloads), or, for Zen's own pages,
  // opened there afresh (this window, with nothing left, closes).
  moveTo(home, tab, select) {
    clearTimeout(this.keepTimer);
    this.keep(true);
    // (Whatever's left, a closed glance say, doesn't keep this window open.)
    setTimeout(() => !window.closed && window.close(), 100);
    let moved;
    if (tab.linkedBrowser?.isRemoteBrowser) {
      moved = home.gBrowser.adoptTab(tab, { selectTab: select });
    } else {
      moved = home.gBrowser.addTrustedTab(tab.linkedBrowser?.currentURI?.spec ?? "about:blank", { inBackground: !select });
      if (select) home.gBrowser.selectedTab = moved;
    }
    if (moved && window.zenithFloatSplit) home.ZenithFloat?.joinSplit(moved, window.zenithFloatSplit, select);
    return moved;
  },

  back(tab = gBrowser.selectedTab) {
    const home = this.home();
    tab = tab && this.own(tab);
    if (!home || !tab) return null;
    this.closing = true;
    const moved = this.moveTo(home, tab, true);
    this.essentialAgain(home, moved);
    home.focus();
    return moved;
  },

  // Run by the home window's own Zenith (this window is closing: what it
  // schedules wouldn't run).
  essentialAgain(home, tab) {
    if (tab && window.zenithFloatEssential) home.ZenithFloat?.makeEssential(tab);
  },

  // Back into the split it floated out of (run by the home window's own
  // Zenith): beside its partners, in its place.
  joinSplit(tab, info, select) {
    setTimeout(() => {
      try {
        const S = window.gZenViewSplitter, partners = info.partners.filter(t => t.isConnected && !t.closing);
        if (!S || !tab.isConnected || !partners.length) return;
        const into = partners.find(t => t.group?.hasAttribute("split-view-group"));
        if (into) {
          S.splitTabs([into, tab], undefined, -1, { activate: !!select });
          // (Joined at the end: moved back to its place.)
          setTimeout(() => {
            const tabs = () => tab.group?.tabs ?? [];
            for (let i = tabs().indexOf(tab); i > info.index && i > 0; i = tabs().indexOf(tab)) {
              if (!SplitReorder.swap(tab, tabs()[i - 1])) break;
            }
          }, 300);
        } else {
          S.splitTabs([...partners.slice(0, info.index), tab, ...partners.slice(info.index)], undefined, info.index, { activate: !!select });
        }
        if (select) gBrowser.selectedTab = tab;
      } catch (e) {
        console.error("[Zenith] float: back into its split", e);
      }
    }, 400);
  },

  makeEssential(tab) {
    setTimeout(() => {
      try {
        if (tab.isConnected && !tab.hasAttribute("zen-essential")) gZenPinnedTabManager?.addToEssentials?.(tab);
      } catch (e) {
        console.error("[Zenith] float: essential again", e);
      }
    }, 300);
  },


  // Home (marked, not selected) without a fuss: Zen quitting, or the window
  // it floats above closing (that window: `to`).
  comeHome(to = this.home()) {
    const tab = this.own();
    if (!to || !tab || this.closing) return null;
    this.closing = true;
    const moved = this.moveTo(to, tab, false);
    if (moved) to.SessionStore.setCustomTabValue(moved, this.MARK, window.zenithFloatEssential ? "essential" : "1");
    return moved;
  },

  // Closed from the float window: back to the main window first, closed
  // there (so it's among that window's closed tabs, marked to float).
  closeFromWindow() {
    const home = this.home(), tab = this.own();
    this.closing = true;
    if (!home || !tab) return window.close();
    const moved = this.moveTo(home, tab, false);
    if (moved) {
      home.SessionStore.setCustomTabValue(moved, this.MARK, window.zenithFloatEssential ? "essential" : "1");
      home.gBrowser.removeTab(moved, { animate: false });
    }
    return moved;
  },
};

/* --- Windows' own: the pointer, a window's owner and corners ---------------------
   For picture-in-picture: where the pointer is and whether its button is
   down (even over other apps), a window kept above one Zen window only,
   and its corners as Theme › Size and shape › Corners says. Windows only; elsewhere these do
   nothing and say nothing. */
const Win32 = {
  load() {
    if (this.api !== undefined) return this.api;
    this.api = null;
    if (Services.appinfo.OS !== "WINNT") return null;
    try {
      const { ctypes } = ChromeUtils.importESModule("resource://gre/modules/ctypes.sys.mjs");
      const u32 = ctypes.open("user32.dll");
      let dwm = null;
      try {
        dwm = ctypes.open("dwmapi.dll");
      } catch {}
      const POINT = new ctypes.StructType("POINT", [{ x: ctypes.int32_t }, { y: ctypes.int32_t }]);
      const api = {
        ctypes, POINT,
        getCursorPos: u32.declare("GetCursorPos", ctypes.winapi_abi, ctypes.int32_t, POINT.ptr),
        keyState: u32.declare("GetAsyncKeyState", ctypes.winapi_abi, ctypes.int16_t, ctypes.int32_t),
        setPos: u32.declare("SetWindowPos", ctypes.winapi_abi, ctypes.int32_t, ctypes.voidptr_t, ctypes.intptr_t, ctypes.int32_t, ctypes.int32_t, ctypes.int32_t, ctypes.int32_t, ctypes.uint32_t),
        getWindow: u32.declare("GetWindow", ctypes.winapi_abi, ctypes.voidptr_t, ctypes.voidptr_t, ctypes.uint32_t),
        setLong: u32.declare(ctypes.size_t.size === 8 ? "SetWindowLongPtrW" : "SetWindowLongW", ctypes.winapi_abi, ctypes.intptr_t, ctypes.voidptr_t, ctypes.int32_t, ctypes.intptr_t),
        dwmSet: dwm?.declare("DwmSetWindowAttribute", ctypes.winapi_abi, ctypes.int32_t, ctypes.voidptr_t, ctypes.uint32_t, ctypes.voidptr_t, ctypes.uint32_t) ?? null,
      };
      window.addEventListener("unload", () => {
        u32.close();
        dwm?.close();
      }, { once: true });
      this.api = api;
    } catch (e) {
      console.error("[Zenith] Windows' own", e);
    }
    return this.api;
  },

  hwnd(win) {
    const api = this.load();
    return api ? api.ctypes.voidptr_t(api.ctypes.UInt64(win.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow).nativeHandle)) : null;
  },

  // The pointer, in device pixels, and whether the left button is down.
  pointer() {
    const api = this.load();
    if (!api) return null;
    const pt = new api.POINT();
    if (!api.getCursorPos(pt.address())) return null;
    // (Down now, or pressed since the last look: a quick click counts.)
    return { x: pt.x, y: pt.y, down: (api.keyState(0x01) & 0x8001) !== 0 };
  },

  // Owned by another window: above it only, minimised and closed with it.
  // (Once owned, left alone: something resets it now and then, so it's
  // looked at again.)
  own(win, owner) {
    const api = this.load();
    if (!api) return false;
    const now = api.ctypes.cast(api.getWindow(this.hwnd(win), 4 /* GW_OWNER */), api.ctypes.uintptr_t).value.toString();
    if (owner && now === api.ctypes.cast(this.hwnd(owner), api.ctypes.uintptr_t).value.toString()) return true;
    api.setLong(this.hwnd(win), -8 /* GWLP_HWNDPARENT */, owner ? api.ctypes.cast(this.hwnd(owner), api.ctypes.intptr_t) : 0);
    // (Above its owner only: not on top of other apps.)
    if (owner) api.setPos(this.hwnd(win), -2 /* HWND_NOTOPMOST */, 0, 0, 0, 0, 0x0013 /* NOSIZE | NOMOVE | NOACTIVATE */);
    return true;
  },

  // Windows 11's corners: square, small round or round.
  corners(win, kind) {
    const api = this.load();
    if (!api?.dwmSet) return;
    const v = new (api.ctypes.ArrayType(api.ctypes.uint32_t, 1))([{ square: 1, soft: 3, round: 2 }[kind] ?? 3]);
    api.dwmSet(this.hwnd(win), 33 /* DWMWA_WINDOW_CORNER_PREFERENCE */, v.address(), 4);
  },
};

/* --- Picture-in-picture: resize, edges, tucking ---------------------------------
   For Firefox's picture-in-picture window:
     - the mouse wheel over it makes it bigger or smaller (the same shape,
       growing away from the screen edge it's nearest);
     - let go of it near a screen edge and it settles against that edge (or
       corner), a small gap away;
     - drop it more than halfway past the left or right edge and it tucks
       away: only a sliver with an arrow stays on screen, the video keeps
       playing. Rest the pointer on the sliver for half a second (or click
       it) and it comes out, its controls working; it goes back once you
       click anywhere else. Drag it away from the edge to keep it out.
   Nothing moves while the pointer merely passes by: the window only moves
   on a rest, a click or a drag. The window has no "moved" event, so its
   place is checked a few times a second while it's open (and only then).
   The front browser window looks after each picture-in-picture window. */
const PiPWindows = {
  PREF: "zenith.plus.pip-extras",
  GAP: 12,
  NEAR: 56,
  SLIVER: 40, // (the outer 14px are the window's resize edge, which the pointer can't hover)
  REST: 300,
  AWAY: 2500, // out for a visit, the pointer away this long: back it goes
  WITHIN: "zenith.plus.pip-within", // "" the screen · zen: inside the Zen window

  init() {
    this.listener = {
      onOpenWindow: xulWin => {
        const win = xulWin.docShell.domWindow;
        win.addEventListener("load", () => this.attach(win), { once: true });
      },
      onCloseWindow() {},
    };
    Services.wm.addListener(this.listener);
    for (const win of Services.wm.getEnumerator("Toolkit:PictureInPicture")) this.attach(win);
    // A click in any Zen window is a click elsewhere: a picture-in-picture
    // that came out for a visit goes back.
    const elsewhere = () => {
      for (const win of Services.wm.getEnumerator("Toolkit:PictureInPicture")) win.zenithPiP?.owner.tuckBack(win);
    };
    window.addEventListener("mousedown", elsewhere, true);
    // The pointer over this window: away from any picture-in-picture that's
    // out for a visit (it goes back after a while).
    const over = e => {
      if (this.lastOver && e.timeStamp - this.lastOver < 250) return;
      this.lastOver = e.timeStamp;
      for (const win of Services.wm.getEnumerator("Toolkit:PictureInPicture")) win.zenithPiP?.away?.(e);
    };
    window.addEventListener("mousemove", over, true);
    onUnload(() => {
      Services.wm.removeListener(this.listener);
      window.removeEventListener("mousedown", elsewhere, true);
      window.removeEventListener("mousemove", over, true);
    });
    window.ZenithPiP = this; // for tools/checks
    window.ZenithWin32 = Win32; // for tools/checks
  },

  on() {
    return Services.prefs.getBoolPref(this.PREF, true);
  },

  attach(win) {
    if (win.document.documentElement.getAttribute("windowtype") !== "Toolkit:PictureInPicture" || win.zenithPiP) return;
    if (Services.wm.getMostRecentWindow("navigator:browser") !== window) return;
    const state = (win.zenithPiP = { owner: this, at: [win.screenX, win.screenY], still: 0, tucked: null, visiting: null, calmUntil: 0 });
    // Its window's corners as Theme › Size and shape › Corners says (Windows 11); inside Zen,
    // above this Zen window only (not other apps) and kept inside it.
    if (Services.prefs.getStringPref(this.WITHIN, "") === "zen") {
      // (Once the window is up: Firefox sets it on top of everything as it
      // shows it.)
      const inside = () => {
        state.inside = (state.inside ?? 0) + 1;
        state.ticks ??= 0;
        try {
          win.docShell.treeOwner.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIAppWindow).zLevel = Ci.nsIAppWindow.normalZ;
          Win32.own(win, window);
        } catch (e) {
          console.error("[Zenith] picture-in-picture: inside Zen", e);
        }
      };
      for (const ms of [300, 1200]) win.setTimeout(inside, ms);
      win.setTimeout(() => this.settle(win, true), 400);
    }
    try {
      Win32.corners(win, Services.prefs.getStringPref("zenith.core.corners", "") || "soft");
    } catch (e) {
      console.error("[Zenith] picture-in-picture: corners", e);
    }
    const wheel = e => this.on() && !state.tucked && this.resize(win, e);
    // Tucked, the pointer over the video would be the page's (another
    // process): a clear cover in the controls' layer catches it.
    const doc = win.document;
    const cover = (state.cover = doc.createElementNS("http://www.w3.org/1999/xhtml", "div"));
    cover.id = "zenith-pip-cover";
    cover.hidden = true;
    (doc.getElementById("controls") ?? doc.body ?? doc.documentElement).append(cover);
    const cancel = () => {
      win.clearTimeout(state.restTimer);
      state.restTimer = null;
    };
    cover.addEventListener("mousedown", e => {
      if (!state.tucked || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
      this.visit(win);
    });
    // A rest: the pointer moved onto the sliver and stayed on it. (Right
    // after tucking, a pointer already there doesn't count until it moves.)
    const rest = () => {
      if (!state.tucked || state.animating || state.restTimer || Date.now() < state.calmUntil) return;
      state.restTimer = win.setTimeout(() => {
        state.restTimer = null;
        if (state.tucked && !state.animating) this.visit(win);
      }, this.REST);
    };
    cover.addEventListener("mousemove", rest);
    cover.addEventListener("mouseenter", rest);
    cover.addEventListener("mouseleave", cancel);
    // Out for a visit: clicking anywhere else puts it back (another app
    // included, once the window has had the focus), and so does the
    // pointer staying away a while. (Away means outside the window: the
    // system reports a leave when the window moves under a still pointer.)
    win.addEventListener("deactivate", () => this.tuckBack(win));
    const layer = doc.getElementById("controls") ?? doc.documentElement;
    const stay = () => {
      win.clearTimeout(state.awayTimer);
      state.awayTimer = null;
    };
    layer.addEventListener("mousemove", stay);
    layer.addEventListener("mouseenter", stay);
    state.away = e => {
      const inside = e.screenX >= win.screenX && e.screenX < win.screenX + win.outerWidth && e.screenY >= win.screenY && e.screenY < win.screenY + win.outerHeight;
      if (!state.visiting || inside || state.awayTimer) return;
      state.awayTimer = win.setTimeout(() => {
        state.awayTimer = null;
        this.tuckBack(win);
      }, this.AWAY);
    };
    layer.addEventListener("mouseleave", state.away);
    win.addEventListener("mouseout", e => !e.relatedTarget && state.away(e));
    win.addEventListener("wheel", wheel, { passive: false });
    const watch = win.setInterval(() => this.watch(win), 150);
    win.addEventListener("unload", () => win.clearInterval(watch), { once: true });
  },

  // Where it lives: the screen, or (Panels › Media › Within) the Zen
  // window it came from, like a float.
  screen(win) {
    if (Services.prefs.getStringPref(this.WITHIN, "") === "zen" && !window.closed && window.windowState !== window.STATE_MINIMIZED) {
      return { L: window.screenX, T: window.screenY, R: window.screenX + window.outerWidth, B: window.screenY + window.outerHeight };
    }
    const s = win.screen;
    return { L: s.availLeft, T: s.availTop, R: s.availLeft + s.availWidth, B: s.availTop + s.availHeight };
  },

  // The window moved and then stayed put for a moment: it was let go (and
  // a visit became its place).
  watch(win) {
    const state = win.zenithPiP;
    // Fullscreen: its own business (moving it would undo it).
    if (this.full(win)) {
      state.at = [win.screenX, win.screenY];
      state.moved = false;
      state.visiting = null;
      state.awaySince = null;
      return;
    }
    if (state.visiting) this.away(win);
    if (state.inside && ++state.ticks % 7 === 0) {
      try {
        Win32.own(win, window);
      } catch {}
    }
    // Inside the Zen window: when the window moves or changes size, it
    // keeps to it.
    if (Services.prefs.getStringPref(this.WITHIN, "") === "zen" && !state.animating) {
      const box = [window.screenX, window.screenY, window.outerWidth, window.outerHeight].join();
      if (state.box && state.box !== box) {
        state.box = box;
        if (state.tucked) this.tuck(win, state.tucked.side);
        else this.settle(win, true);
        return;
      }
      state.box = box;
    }
    const at = [win.screenX, win.screenY];
    if (at[0] !== state.at[0] || at[1] !== state.at[1]) {
      state.at = at;
      state.still = 0;
      state.moved = !state.animating;
      return;
    }
    if (!state.moved || ++state.still < 2) return;
    state.moved = false;
    state.visiting = null;
    if (this.on() && !state.tucked) this.settle(win);
  },

  // Near an edge: against it. Mostly past a side edge: tucked. (Inside
  // the Zen window, never past its edges.)
  settle(win, keep = false) {
    const { L, T, R, B } = this.screen(win);
    const x = win.screenX, y = win.screenY, w = win.outerWidth, h = win.outerHeight;
    if (!keep && x + w / 2 < L) return this.tuck(win, "left");
    if (!keep && x + w / 2 > R) return this.tuck(win, "right");
    let nx = x, ny = y;
    if (x - L < this.NEAR) nx = L + this.GAP;
    else if (R - (x + w) < this.NEAR) nx = R - w - this.GAP;
    if (y - T < this.NEAR) ny = T + this.GAP;
    else if (B - (y + h) < this.NEAR) ny = B - h - this.GAP;
    ny = Math.min(Math.max(ny, T), B - h);
    if (Services.prefs.getStringPref(this.WITHIN, "") === "zen") nx = Math.min(Math.max(nx, L + this.GAP), R - w - this.GAP);
    if (nx !== x || ny !== y) this.glide(win, nx, ny);
  },

  tuck(win, side) {
    const state = win.zenithPiP;
    const { L, T, R, B } = this.screen(win);
    const w = win.outerWidth, h = win.outerHeight;
    const y = Math.min(Math.max(win.screenY, T + this.GAP), B - h - this.GAP);
    state.tucked = { side, y };
    state.visiting = null;
    state.awaySince = null;
    win.clearTimeout(state.awayTimer);
    state.awayTimer = null;
    state.cover.hidden = false;
    win.document.documentElement.setAttribute("zenith-pip-tucked", side);
    this.glide(win, side === "left" ? L - w + this.SLIVER : R - this.SLIVER, y, () => (state.calmUntil = Date.now() + 400));
  },

  // Out for a visit: the whole window by its edge, its controls working
  // (the cover goes), and the focus, so a click elsewhere is noticed.
  visit(win) {
    const state = win.zenithPiP, { side, y } = state.tucked;
    const { L, R } = this.screen(win);
    state.visiting = state.tucked;
    state.tucked = null;
    state.cover.hidden = true;
    win.document.documentElement.removeAttribute("zenith-pip-tucked");
    this.glide(win, side === "left" ? L + this.GAP : R - win.outerWidth - this.GAP, y);
    try {
      win.focus();
    } catch {}
  },

  // Out for a visit: the pointer away from it a while, or a click anywhere
  // else (another app included), puts it back. Read from the system, as
  // the window gets no word of a pointer or a click elsewhere.
  away(win) {
    const state = win.zenithPiP, p = Win32.pointer();
    if (!p || state.animating) return;
    const k = win.devicePixelRatio || 1;
    const inside = p.x >= win.screenX * k && p.x < (win.screenX + win.outerWidth) * k && p.y >= win.screenY * k && p.y < (win.screenY + win.outerHeight) * k;
    if (inside) {
      state.awaySince = null;
      return;
    }
    if (p.down) return this.tuckBack(win);
    state.awaySince ??= Date.now();
    if (Date.now() - state.awaySince > this.AWAY) this.tuckBack(win);
  },

  full(win) {
    return !!(win.document.fullscreenElement || win.windowState === win.STATE_FULLSCREEN || win.fullScreen);
  },

  tuckBack(win) {
    const state = win.zenithPiP;
    // (Going fullscreen takes the focus away for a moment: not a click
    // elsewhere.)
    if (!state?.visiting || state.animating || !this.on() || this.full(win)) return;
    this.tuck(win, state.visiting.side);
  },

  // A short slide to a place (a few steps; the window can't be animated).
  glide(win, x, y, done = null) {
    const state = win.zenithPiP;
    const [x0, y0] = [win.screenX, win.screenY], steps = 6;
    state.animating = true;
    let i = 0;
    const step = () => {
      i++;
      const k = 1 - (1 - i / steps) ** 3;
      win.moveTo(Math.round(x0 + (x - x0) * k), Math.round(y0 + (y - y0) * k));
      if (i < steps) win.setTimeout(step, 16);
      else win.setTimeout(() => {
        state.at = [win.screenX, win.screenY];
        state.animating = false;
        state.moved = false;
        done?.();
      }, 200);
    };
    step();
  },

  // A wheel notch: 8% bigger or smaller, the same shape, growing away from
  // the nearest screen edges.
  resize(win, e) {
    e.preventDefault();
    const { L, T, R, B } = this.screen(win);
    const w = win.outerWidth, h = win.outerHeight, x = win.screenX, y = win.screenY;
    const k = e.deltaY < 0 ? 1.08 : 1 / 1.08;
    const nw = Math.round(Math.min(Math.max(w * k, 180), (R - L) * 0.9));
    const nh = Math.round((nw * h) / w);
    const right = x + w / 2 > (L + R) / 2, bottom = y + h / 2 > (T + B) / 2;
    const nx = right ? x + w - nw : x, ny = bottom ? y + h - nh : y;
    win.zenithPiP.animating = true;
    win.resizeTo(nw, nh);
    win.moveTo(Math.min(Math.max(nx, L), R - nw), Math.min(Math.max(ny, T), B - nh));
    win.setTimeout(() => {
      win.zenithPiP.at = [win.screenX, win.screenY];
      win.zenithPiP.animating = false;
    }, 120);
  },
};

/* --- Start page (about:zenith-start) -----------------------------------------
   A clock, a search box (Peek's engine) that also finds your bookmarks, and
   the bookmarks with number keys; see-through, on the window's glass. As
   the home page (Firefox's, through the bridge: yours comes back with Off),
   so the Home button and new windows that open the home page show it. The
   page lives in plus/pages; it's registered at once (its text read there
   and then), so a home page restored at start never misses it. */
const StartPage = {
  PREF: "zenith.plus.startpage",
  URL: "about:zenith-start",

  init() {
    this.register();
    // (0.12.0's "On, with the weather" is now On plus its own weather switch.)
    if (Services.prefs.getStringPref(this.PREF, "") === "weather") {
      Services.prefs.setStringPref(this.PREF, "on");
      Services.prefs.setBoolPref("zenith.plus.startpage-weather", true);
    }
    // "on": the home page; "newtab": new tabs too (Zen's URL bar on Ctrl+T
    // gives way to it, and comes back with the rest when it's off).
    const apply = () => {
      const mode = Services.prefs.getStringPref(this.PREF, "");
      const on = !["", "off"].includes(mode), newtab = mode === "newtab";
      Bridge.apply("start", { "browser.startup.homepage": on ? this.URL : null });
      Bridge.apply("start-newtab", { "zen.urlbar.replace-newtab": newtab ? false : null });
      try {
        const { AboutNewTab } = ChromeUtils.importESModule("resource:///modules/AboutNewTab.sys.mjs");
        if (newtab && AboutNewTab.newTabURL !== this.URL) AboutNewTab.newTabURL = this.URL;
        else if (!newtab && AboutNewTab.newTabURL === this.URL) AboutNewTab.resetNewTabURL();
      } catch (e) {
        console.error("[Zenith] start page for new tabs", e);
      }
    };
    Services.prefs.addObserver(this.PREF, apply);
    onUnload(() => Services.prefs.removeObserver(this.PREF, apply));
    apply();
  },

  register() {
    return registerAbout("zenith-start", "start.html");
  },
};

// A page of Zenith's own at about:<name> (its file in plus/pages, read
// there and then, so a tab restored at start never meets an unknown page;
// one that did is reloaded).
function registerAbout(name, file) {
  const { NetUtil } = ChromeUtils.importESModule("resource://gre/modules/NetUtil.sys.mjs");
  const read = url => {
    const stream = NetUtil.newChannel({ uri: url, loadUsingSystemPrincipal: true }).open();
    try {
      return NetUtil.readInputStreamToString(stream, stream.available(), { charset: "UTF-8" });
    } finally {
      stream.close();
    }
  };
  for (const d of ["../pages/", "zenith-pages/"]) {
    try {
      const url = new URL(`${d}${file}`, import.meta.url).href;
      const text = read(url);
      const about = ChromeUtils.importESModule(new URL(`${d}about.sys.mjs`, import.meta.url).href);
      about.register(name, url, text);
      about.revive(name);
      SessionStore.promiseAllWindowsRestored?.then(() => about.revive(name));
      // (A tab restored later, a scroller's column coming into view, say,
      // may still have come up in a page's process: put right too.)
      const restored = e => e.target?.linkedBrowser?.currentURI?.spec?.startsWith(`about:${name}`) && setTimeout(() => about.revive(name), 300);
      gBrowser.tabContainer.addEventListener("SSTabRestored", restored);
      onUnload(() => gBrowser.tabContainer.removeEventListener("SSTabRestored", restored));
      return true;
    } catch {}
  }
  console.error(`[Zenith] about:${name}: plus/pages isn't there`);
  return false;
}

/* --- about:zenith-fetch (:fetch): your setup as fastfetch prints a system's ----- */
const FetchPage = {
  URL: "about:zenith-fetch",

  init() {
    window.ZenithFetch = this; // the switcher's :fetch, tools/checks
    this.ready = registerAbout("zenith-fetch", "fetch.html");
  },

  open() {
    if (!(this.ready ||= registerAbout("zenith-fetch", "fetch.html"))) return;
    const tab = gBrowser.visibleTabs.find(t => t.linkedBrowser?.currentURI?.spec === this.URL);
    if (tab) {
      gBrowser.selectedTab = tab;
      tab.linkedBrowser.reload();
    } else openTrustedLinkIn(this.URL, "tab");
  },
};

/* --- Help (about:zenith-help) -------------------------------------------------
   What Zenith can do and how, each with a "Try it", and every key as it's
   set now (KeySheet's). :help opens it (":help tiles" at that part), or
   goes to it if it's open in this space. "Beside" tiles it next to the
   page you came from. */
const HelpPage = {
  URL: "about:zenith-help",

  init() {
    window.ZenithHelp = this; // the switcher's :help, the page itself, tools/checks
    this.ready = registerAbout("zenith-help", "help.html");
  },

  open(topic = "") {
    if (!(this.ready ||= registerAbout("zenith-help", "help.html"))) return;
    const url = this.URL + (topic ? `#${encodeURIComponent(topic.trim().toLowerCase())}` : "");
    const tab = gBrowser.visibleTabs.find(t => t.linkedBrowser?.currentURI?.spec.startsWith(this.URL));
    if (!tab) this.from = gBrowser.selectedTab;
    if (tab) {
      gBrowser.selectedTab = tab;
      if (topic) tab.linkedBrowser.browsingContext?.window?.location?.replace(url);
    } else openTrustedLinkIn(url, "tab");
  },

  // The page beside the tab it was opened from (or the one before it).
  beside(tab) {
    if (!tab || Tiler.data(tab)) return;
    const tabs = gBrowser.visibleTabs.filter(t => t !== tab && !t.hasAttribute("zen-empty-tab") && !t.hasAttribute("zen-glance-tab"));
    const from = this.from?.isConnected && this.from !== tab && tabs.includes(this.from) ? this.from : tabs[Math.max(0, gBrowser.visibleTabs.indexOf(tab) - 1)] ?? tabs[0];
    if (from) Tiler.insert(tab, from, "right");
  },

  groups: () => KeySheet.groups(),
  links: () => LinkClicks.read(),
};

/* --- Zenith's helpers inside web pages ----------------------------------------
   Window actors from plus/pages, registered the first time they're needed
   (once per run of Zen: every window shares them). Firefox lets an actor
   into a web page's process only when it says it's safe there; Zenith's
   only draw on or restyle the page, and take nothing from it. */
const PageActors = {
  ready: new Map(),

  async url(file) {
    for (const d of ["../pages/", "zenith-pages/"]) {
      const u = new URL(`${d}${file}`, import.meta.url).href;
      if (await fetch(u).then(r => r.ok, () => false)) return u;
    }
    return null;
  },

  // A child only, in every page of some sites, from the page's start.
  async child(name, file, events, matches) {
    const url = await this.url(file);
    if (!url) return;
    try {
      ChromeUtils.registerWindowActor(name, { child: { esModuleURI: url, events }, matches, safeForUntrustedWebProcess: true });
    } catch (e) {
      if (e.name !== "NotSupportedError") console.error(`[Zenith] ${name}`, e); // (another window registered it)
    }
  },

  register(name, file) {
    if (!this.ready.has(name)) {
      this.ready.set(name, (async () => {
        const url = await this.url(file);
        if (!url) throw new Error(`plus/pages/${file} isn't there`);
        try {
          ChromeUtils.registerWindowActor(name, { parent: { esModuleURI: url }, child: { esModuleURI: url }, safeForUntrustedWebProcess: true });
        } catch (e) {
          if (e.name !== "NotSupportedError") throw e; // (another window registered it)
        }
      })());
    }
    return this.ready.get(name);
  },

  // The actor in a tab's page, or null (not a web page, or gone).
  async in(browser, name, file) {
    await this.register(name, file);
    try {
      return browser?.browsingContext?.currentWindowGlobal?.getActor(name) ?? null;
    } catch {
      return null;
    }
  },
};

/* --- Link hints (Alt+;, one of the Shell's keys) ----------------------------------
   Vim-style: a few letters on every link, button and field you can see in
   the page; type them to follow it. Alt+Shift+J opens the link in a new tab
   in the background. The labels are drawn by plus/pages/link-hints.sys.mjs,
   a window actor that runs where the page runs; this registers it the first
   time it's used and sends it the accent colour. */
const LinkHints = {
  PREF: "zenith.plus.link-hints",

  init() {
    const commandset = document.createXULElement("commandset");
    for (const [id, newTab] of [["zenith-hints", false], ["zenith-hints-tab", true]]) {
      const command = document.createXULElement("command");
      command.id = `${id}-command`;
      command.addEventListener("command", () => this.show(newTab).catch(e => console.error("[Zenith] link hints", e)));
      commandset.append(command);
    }
    root.append(commandset);
    window.ZenithHints = this; // for tools/checks
  },

  // (Safe in a web page's process: it only draws labels and clicks what
  // you pick; it takes nothing from the page to the browser.)
  register() {
    return PageActors.register("ZenithHints", "link-hints.sys.mjs");
  },

  async show(newTab) {
    if (!Services.prefs.getBoolPref(this.PREF, true)) return;
    const browser = gBrowser.selectedBrowser;
    await this.register();
    const page = browser.browsingContext?.currentWindowGlobal;
    if (!page) return;
    this.probe ??= root.appendChild(el("div", { hidden: "true", style: "color: var(--zth-accent, AccentColor)" }));
    const accent = getComputedStyle(this.probe).color;
    const [r, g, b] = (accent.match(/[\d.]+/g) ?? [0, 0, 0]).map(Number);
    const ink = 0.2126 * r + 0.7152 * g + 0.0722 * b > 150 ? "#111" : "#fff";
    browser.focus();
    page.getActor("ZenithHints").sendAsyncMessage("show", { newTab, accent, ink });
  },
};

/* --- The first page, sooner ----------------------------------------------------
   As Zen starts, the page you were on is loaded only once Firefox restores
   the session (a second or two in). Zenith opens the connection to its site
   straight away (the name looked up, connected, the secure handshake done),
   as Firefox itself does for a link you're about to click, so the page
   starts arriving the moment Firefox asks for it. Once per run of Zen,
   nothing is loaded, and nothing happens if the page isn't on the web. */
const WarmStart = {
  async init() {
    window.ZenithWarmStart = this; // for tools/checks
    // (0.12.2's picture of the last page is gone, and so is the picture.)
    if (Services.prefs.prefHasUserValue("zenith.internal.last-page")) {
      Services.prefs.clearUserPref("zenith.internal.last-page");
      Services.prefs.clearUserPref("zenith.plus.last-page");
      IOUtils.remove(PathUtils.join(PathUtils.profileDir, "zenith-last-page.jpg"), { ignoreAbsent: true }).catch(() => {});
    }
    try {
      const SessionStartup = sessionStartup();
      if (!SessionStartup || SessionStartup.zenithWarmed) return;
      SessionStartup.zenithWarmed = true;
      await SessionStartup.onceInitialized;
      const state = SessionStartup.state;
      const win = state?.windows?.[Math.max(0, (state.selectedWindow ?? 1) - 1)] ?? state?.windows?.[0];
      const tab = win?.tabs?.[Math.max(0, (win.selected ?? 1) - 1)];
      const entry = tab?.entries?.[Math.max(0, (tab.index ?? tab.entries?.length ?? 1) - 1)];
      const url = entry?.url;
      if (!url || !/^https?:/.test(url)) return;
      const uri = Services.io.newURI(url);
      const principal = Services.scriptSecurityManager.createContentPrincipal(uri, { userContextId: tab.userContextId ?? 0 });
      Services.io.QueryInterface(Ci.nsISpeculativeConnect).speculativeConnect(uri, principal, null, false);
      this.warmed = uri.host;
    } catch (e) {
      console.error("[Zenith] warm start", e);
    }
  },
};

/* --- Delete a download from its list ---------------------------------------------
   A bin button beside "Show in folder" on each finished download: in the
   sidebar's downloads list (the Library button's list), in Zen's Library
   (Downloads) and in Firefox's Library window. One click deletes the file
   and takes it off the list; or two (Panels › Downloads), the first turning
   the bin red to ask; or no button at all. */
const DownloadDelete = {
  PREF: "zenith.plus.download-delete",

  init() {
    this.adds = [];
    this.watchSidebar();
    this.watchLibrary();
    // Off takes the buttons away (here and in the Library window); on again
    // puts them back.
    const mode = () => {
      if (this.mode === "off") {
        for (const w of [window, ...Services.wm.getEnumerator("Places:Organizer")]) {
          for (const b of w.document.querySelectorAll(".zenith-download-delete")) b.remove();
        }
      } else {
        for (const add of this.adds) add();
      }
    };
    Services.prefs.addObserver(this.PREF, mode);
    onUnload(() => Services.prefs.removeObserver(this.PREF, mode));
    this.listener = { onOpenWindow: x => {
      const w = x.docShell.domWindow;
      w.addEventListener("load", () => w.location.href.startsWith("chrome://browser/content/places/places.xhtml") && this.watchLibraryWindow(w), { once: true });
    }, onCloseWindow() {} };
    Services.wm.addListener(this.listener);
    onUnload(() => Services.wm.removeListener(this.listener));
    window.ZenithDownloadDelete = this; // for tools/checks
  },

  // The file goes and so does its line in the list; the page it came from
  // leaves your history too only if Firefox's own Delete is set to do that.
  async remove(download) {
    const clear = Math.max(1, Services.prefs.getIntPref("browser.download.clearHistoryOnDelete", 0));
    await window.DownloadsCommon.deleteDownloadFiles(download, clear);
  },

  // How many clicks a delete takes: "" one · "confirm" two · "off" none
  // (no buttons).
  get mode() {
    return Services.prefs.getStringPref(this.PREF, "");
  },

  // A bin button. With two clicks: the first turns it red and asks, the
  // second (within three seconds, on the same download) deletes. Zen
  // reuses rows for other downloads, so the asking is tied to the
  // download it was for, and ends after a delete.
  button(doc, getDownload, xul = true) {
    const b = xul ? doc.createXULElement("toolbarbutton") : doc.createElement("button");
    b.className = xul ? "toolbarbutton-1 zenith-download-delete" : "zenith-download-delete";
    const img = xul ? doc.createXULElement("image") : doc.createElement("img");
    img.className = "toolbarbutton-icon";
    img.setAttribute("src", "chrome://browser/skin/zen-icons/trash.svg");
    b.append(img);
    const tip = text => {
      b.setAttribute("tooltiptext", text);
      b.setAttribute("title", text);
    };
    const calm = () => {
      doc.defaultView?.clearTimeout(b.zenithTimer);
      b.removeAttribute("confirm");
      b.zenithFor = null;
      tip("Delete the file");
    };
    b.zenithCalm = calm;
    calm();
    b.addEventListener("click", e => {
      e.stopPropagation();
      e.preventDefault();
      const d = getDownload();
      if (!d) return;
      if (this.mode === "confirm" && b.zenithFor !== d) {
        calm();
        b.setAttribute("confirm", "true");
        b.zenithFor = d;
        tip("Click again to delete the file (it can't be brought back)");
        b.zenithTimer = doc.defaultView?.setTimeout(calm, 3000);
        return;
      }
      calm();
      this.remove(d).catch(err => console.error("[Zenith] deleting a download", err));
    });
    return b;
  },

  finished: d => d?.succeeded && !d.error && d.target?.exists !== false,

  // The sidebar's list: each row knows its download.
  watchSidebar() {
    const add = () => {
      if (this.mode === "off") return;
      for (const row of document.querySelectorAll("#zen-library-download-list .zen-library-download-list-download")) {
        const had = row.querySelector(".zenith-download-delete");
        if (had && had.zenithFor && had.zenithFor !== row.download) had.zenithCalm?.();
        if (had || !this.finished(row.download)) continue;
        const show = row.querySelector(".zen-library-download-action");
        const b = this.button(document, () => row.download);
        if (show) show.after(b);
        else row.append(b);
      }
    };
    this.adds.push(add);
    const watcher = new MutationObserver(add);
    const start = () => {
      const list = document.getElementById("zen-library-download-list");
      if (!list) return false;
      watcher.observe(list, { childList: true, subtree: true });
      add();
      return true;
    };
    if (!start()) {
      const foot = document.getElementById("zen-sidebar-foot-buttons");
      const later = new MutationObserver(() => start() && later.disconnect());
      if (foot) later.observe(foot, { childList: true, subtree: true });
      onUnload(() => later.disconnect());
    }
    onUnload(() => watcher.disconnect());
  },

  // Zen's Library, Downloads: its rows don't carry their download, so each
  // is found by its file name (and where it came from). (Its sections draw
  // inside shadow roots: they're searched, and watched, too.)
  watchLibrary() {
    const lib = document.querySelector("zen-library");
    if (!lib) return;
    const roots = () => {
      const out = [lib];
      for (let i = 0; i < out.length; i++) {
        for (const n of out[i].querySelectorAll("*")) if (n.shadowRoot) out.push(n.shadowRoot);
        if (out[i].shadowRoot) out.push(out[i].shadowRoot);
      }
      return [...new Set(out)];
    };
    const watched = new WeakSet();
    const add = async () => {
      for (const r of roots()) {
        if (watched.has(r)) continue;
        watched.add(r);
        watcher.observe(r, { childList: true, subtree: true });
      }
      if (this.mode === "off") return;
      const rows = roots().flatMap(r => [...r.querySelectorAll(".zen-library-row")])
        .filter(r => !r.querySelector(".zenith-download-delete") && r.querySelector(".zen-library-download-url, .zen-library-download-status"));
      if (!rows.length) return;
      const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
      const all = (await (await Downloads.getList(Downloads.ALL)).getAll()).filter(d => this.finished(d));
      for (const row of rows) {
        const name = row.querySelector(".zen-library-row-title")?.textContent.trim();
        const from = row.querySelector(".zen-library-download-url")?.textContent.trim() ?? "";
        const find = () => all.find(d => PathUtils.filename(d.target.path) === name && (!from || (d.source?.url ?? "").includes(from)));
        if (!name || !find() || row.querySelector(".zenith-download-delete")) continue;
        const actions = row.querySelector(".zen-library-row-actions");
        const more = actions?.querySelector("[data-l10n-id='library-downloads-more-button']");
        const b = this.button(document, find);
        if (more) more.before(b);
        else actions?.append(b);
      }
    };
    this.adds.push(add);
    const watcher = new MutationObserver(() => {
      clearTimeout(this.libTimer);
      this.libTimer = setTimeout(add, 60);
    });
    add();
    onUnload(() => watcher.disconnect());
  },

  // Firefox's Library window (Manage downloads).
  watchLibraryWindow(w) {
    const doc = w.document;
    const add = () => {
      if (this.mode === "off") return;
      for (const item of doc.querySelectorAll("#downloadsListBox richlistitem")) {
        const d = item._shell?.download;
        if (item.querySelector(".zenith-download-delete") || !this.finished(d)) continue;
        const b = this.button(doc, () => item._shell?.download);
        (item.querySelector(".downloadButton") ?? item.lastElementChild)?.before(b);
      }
    };
    const box = doc.getElementById("downloadsListBox");
    if (!box) return;
    this.adds.push(add);
    w.addEventListener("unload", () => (this.adds = this.adds.filter(a => a !== add)), { once: true });
    new MutationObserver(add).observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ["state"] });
    add();
  },
};

/* --- Compact mode: the sidebar stays while a tooltip is under the pointer -------
   Firefox's tooltips are little windows of their own. Moving quickly over
   the sidebar (its downloads list, say), the pointer can land on one as it
   appears: for the window, the pointer has left the sidebar (to nowhere),
   and Zen starts tucking it away under your hand. Such a "leave" with the
   pointer still inside the sidebar is held back; once the pointer is
   really elsewhere (no tooltip open, the sidebar not hovered), Zen is told
   after all. */
const SidebarHover = {
  init() {
    const guard = e => {
      if (e.target !== gNavToolbox || e.relatedTarget || !e.isTrusted) return;
      const r = gNavToolbox.getBoundingClientRect();
      if (e.clientX <= r.left + 1 || e.clientX >= r.right - 1 || e.clientY <= r.top + 1 || e.clientY >= r.bottom - 1) return;
      e.stopImmediatePropagation();
      this.watch();
    };
    window.addEventListener("mouseleave", guard, true);
    onUnload(() => {
      window.removeEventListener("mouseleave", guard, true);
      clearInterval(this.timer);
    });
  },

  // Until the pointer is back on the sidebar (nothing to do) or somewhere
  // else with no tooltip open (Zen gets its leave).
  watch() {
    clearInterval(this.timer);
    let checks = 0, away = 0;
    this.timer = setInterval(() => {
      const tooltip = [...document.querySelectorAll("tooltip")].some(t => t.state === "open" || t.state === "showing");
      if (gNavToolbox.matches(":hover")) away = 0;
      else if (!tooltip) away++;
      if (away >= 2) gNavToolbox.dispatchEvent(new MouseEvent("mouseleave", { bubbles: false }));
      if (away >= 2 || gNavToolbox.matches(":hover") && !tooltip || ++checks > 150) clearInterval(this.timer);
    }, 120);
  },
};

/* --- Window state for the CSS ------------------------------------------------
   A few things Zenith's CSS reacts to live deep in the window: the selected
   tab's container, a muted selected tab, a tab using your camera, a page
   that isn't secure, the sidebar sliding out in compact mode. CSS can find
   them itself with :has(), but then the browser searches the whole window
   for them whenever anything changes (a third of every tab switch). This
   copies them onto the window's root the moment they change instead:
     zenith-container="<colour>"  the selected tab's container colour
     zenith-tab-muted             the selected tab is muted
     zenith-sharing               a tab is using the camera, mic or screen
     zenith-insecure              the page is plain HTTP (not a blank page,
                                  not while the URL bar is open)
     zenith-sidebar-out           compact mode's sidebar is out (hovered,
                                  shown, or holding a menu)
     zenith-sidebar-moving        it's flashing a popup or dragging a tab */
const WindowState = {
  TAB_ATTRS: new Set(["muted", "sharing", "usercontextid"]),
  OUT: ["zen-has-hover", "zen-user-show", "has-popup-menu", "zen-compact-mode-active"],
  MOVING: ["flash-popup", "movingtab"],

  init() {
    const tabs = gBrowser.tabContainer;
    const update = () => this.update();
    const changed = e => (e.detail?.changed ?? []).some(a => this.TAB_ATTRS.has(a)) && this.soon();
    const closed = () => this.soon();
    tabs.addEventListener("TabSelect", update);
    tabs.addEventListener("TabAttrModified", changed);
    tabs.addEventListener("TabClose", closed);
    const watcher = new MutationObserver(update);
    const watch = (node, attributeFilter) => node && watcher.observe(node, { attributes: true, attributeFilter });
    watch(document.getElementById("urlbar"), ["open", "pageproxystate"]);
    watch(document.getElementById("identity-box"), ["class"]);
    watch(gNavToolbox, [...this.OUT, ...this.MOVING]);
    onUnload(() => {
      tabs.removeEventListener("TabSelect", update);
      tabs.removeEventListener("TabAttrModified", changed);
      tabs.removeEventListener("TabClose", closed);
      watcher.disconnect();
      cancelAnimationFrame(this.frame);
    });
    this.update();
  },

  soon() {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.update();
    });
  },

  // Attributes are only touched when they change: every change restyles.
  flag(name, on, value = "") {
    if (!on) {
      if (root.hasAttribute(name)) root.removeAttribute(name);
    } else if (root.getAttribute(name) !== value) {
      root.setAttribute(name, value);
    }
  },

  update() {
    const tab = gBrowser.selectedTab;
    const box = tab?.getAttribute("usercontextid");
    const colour = box && box !== "0" ? ([...tab.classList].find(c => c.startsWith("identity-color-"))?.slice(15) ?? "") : null;
    this.flag("zenith-container", colour !== null, colour ?? "");
    this.flag("zenith-tab-muted", !!tab?.hasAttribute("muted"));
    this.flag("zenith-sharing", gBrowser.tabs.some(t => t.hasAttribute("sharing")));
    const bar = document.getElementById("urlbar");
    const insecure = bar?.getAttribute("pageproxystate") === "valid" && !bar.hasAttribute("open") &&
      !!document.getElementById("identity-box")?.classList.contains("notSecure") && !tab?.hasAttribute("zen-empty-tab");
    this.flag("zenith-insecure", insecure);
    this.flag("zenith-sidebar-out", this.OUT.some(a => gNavToolbox.hasAttribute(a)));
    this.flag("zenith-sidebar-moving", this.MOVING.some(a => gNavToolbox.hasAttribute(a)));
  },
};

/* --- Dock: the edge the sidebar sits on ----------------------------------------
   One answer, for every script, to "which edge is the bar on" (left, right;
   top when Zen's tabs aren't vertical), and one way to move it: Zen's own
   setting, so Zen lays out the window around it (window buttons included).
   Scripts ask ZenithDock.edge, .near (the page's side beside the bar) and
   .far, and hear "ZenithDock" on the window when it moves. Zenith's CSS
   reads Zen's [zen-right-side] itself (nothing to wait for at start).
   Groundwork for a tiling layout, where the bar can sit on any edge. */
const Dock = {
  init() {
    this.last = this.edge;
    const moved = new MutationObserver(() => {
      if (this.edge === this.last) return;
      this.last = this.edge;
      window.dispatchEvent(new CustomEvent("ZenithDock", { detail: { edge: this.last } }));
    });
    moved.observe(root, { attributeFilter: ["zen-right-side"] });
    onUnload(() => moved.disconnect());
    window.ZenithDock = this;
  },

  get edge() {
    if (!Services.prefs.getBoolPref("zen.tabs.vertical", true)) return "top";
    return root.getAttribute("zen-right-side") === "true" ? "right" : "left";
  },

  get near() {
    return this.edge === "right" ? "right" : "left";
  },

  get far() {
    return this.near === "left" ? "right" : "left";
  },

  set(edge) {
    Services.prefs.setBoolPref("zen.tabs.vertical.right-side", edge === "right");
  },
};

const SidebarWidth = {
  init() {
    const tb = gNavToolbox;
    // Zen tucks the hidden sidebar away with a translate, which the offsets
    // ignore: they give where it sits when shown.
    // Measured when the browser lays out anyway (the resize observer's
    // first call comes with the first layout, a frame for the rest): asking
    // for sizes straight away would make the window lay itself out early,
    // before its first picture.
    const measure = () => {
      const push = Dock.edge === "right" ? window.innerWidth - tb.offsetLeft : tb.offsetLeft + tb.offsetWidth;
      root.style.setProperty("--zth-sidebar-push", `${Math.max(0, Math.round(push))}px`);
    };
    let frame = 0;
    const soon = () => (frame ||= requestAnimationFrame(() => {
      frame = 0;
      measure();
    }));
    const resize = new ResizeObserver(measure);
    resize.observe(tb);
    const attrs = new MutationObserver(soon);
    attrs.observe(root, { attributeFilter: ["zen-compact-mode", "zen-right-side", "zen-sidebar-expanded"] });
    window.addEventListener("resize", soon);
    onUnload(() => {
      resize.disconnect();
      attrs.disconnect();
      window.removeEventListener("resize", soon);
      cancelAnimationFrame(frame);
    });
  },
};

/* --- Ctrl+Tab like Alt+Tab ---------------------------------------------------
   "Recently used" turns on Firefox's own recently-used order for Ctrl+Tab:
   hold Ctrl and press Tab to step back through the tabs you used last, with
   a row of page pictures (Zenith styles it), and let go of Ctrl to land,
   as Alt+Tab does with windows. Zen keeps it within the space. "In order,
   with pictures" shows the same row in the sidebar's order instead. Through
   the bridge, so your own setting comes back with "In order". */
const CtrlTabOrder = {
  PREF: "zenith.plus.ctrl-tab",

  init() {
    window.ZenithCtrlTab = this; // for tools/checks
    const apply = () => this.apply();
    Services.prefs.addObserver(this.PREF, apply);
    onUnload(() => {
      Services.prefs.removeObserver(this.PREF, apply);
      this.ownOrder(false);
      this.backwards(false);
    });
    apply();
  },

  // "order" (Zen's: no pictures), "pictures" (in order, with pictures) or
  // "recent" (recently used, with pictures). Both picture kinds are
  // Firefox's recently-used Ctrl+Tab; "pictures" hands it the tabs in their
  // order instead, starting from this one, so Ctrl+Tab steps down the list.
  // With either, Ctrl+Shift+Tab starts the row going back (Firefox would
  // open its list of all tabs instead).
  apply() {
    const mode = Services.prefs.getStringPref(this.PREF, "") || "order";
    Bridge.apply("ctrltab", { "browser.ctrlTab.sortByRecentlyUsed": mode === "order" ? null : true });
    this.ownOrder(mode === "pictures");
    this.backwards(mode !== "order");
    try {
      window.ctrlTab?.readPref?.();
    } catch {}
  },

  backwards(on) {
    const C = window.ctrlTab;
    if (!C) return;
    this.keyDown ??= C.onKeyDown;
    if (!on) {
      C.onKeyDown = this.keyDown;
      return;
    }
    const orig = this.keyDown;
    C.onKeyDown = function (event) {
      const cycle = window.ShortcutUtils?.getSystemActionForEvent?.(event) === window.ShortcutUtils?.CYCLE_TABS;
      if (!cycle || !event.shiftKey || this.isOpen || event.defaultPrevented) return orig.call(this, event);
      event.preventDefault();
      event.stopPropagation();
      document.addEventListener("keyup", this, { mozSystemGroup: true });
      const tabs = gBrowser.visibleTabs;
      if (tabs.length > 2 && CtrlTabOrder.all) {
        this.open();
        CtrlTabOrder.step(this, -1);
        CtrlTabOrder.step(this, -1);
      } else if (tabs.length > 2) {
        this.open();
        // From the next one (open's choice), back past this one to the
        // last; moved directly, so the pictures still wait Firefox's 200ms
        // (stepping with advanceFocus would show them at once).
        const back = i => {
          do i = i > 0 ? i - 1 : this.previews.length - 1;
          while (this.previews[i].hidden);
          return i;
        };
        this._selectedIndex = back(back(this._selectedIndex));
        if (this.selected?._tab) gBrowser.warmupTab(this.selected._tab);
      } else if (tabs.length === 2) {
        gBrowser.selectedTab = tabs[tabs[0].selected ? 1 : 0];
      }
    };
  },

  ownOrder(on) {
    const C = window.ctrlTab;
    if (!C) return;
    this.firefox ??= Object.getOwnPropertyDescriptor(C, "tabList");
    this.open ??= C.open;
    this.advance ??= C.advanceFocus;
    if (on) {
      const self = this;
      Object.defineProperty(C, "tabList", { get: () => this.shown(), configurable: true, enumerable: true });
      // (Firefox starts on the second picture: here, the tab after yours.)
      const open = this.open;
      C.open = function (...args) {
        const r = open.apply(this, args);
        this._selectedIndex = self.cursor - self.from;
        return r;
      };
      C.advanceFocus = function (forward) {
        const p = self.step(this, forward ? 1 : -1);
        if (p?._tab) gBrowser.warmupTab(p._tab);
        if (this._timer) {
          clearTimeout(this._timer);
          this._timer = null;
          this._openPanel();
        }
      };
    } else if (this.firefox) {
      Object.defineProperty(C, "tabList", this.firefox);
      C.open = this.open;
      C.advanceFocus = this.advance;
      this.all = null;
    }
  },

  // The row: as many pictures as it holds, from this space's tabs in order;
  // stepping past either end moves it along, so every tab comes round.
  // (Set afresh each time it opens.)
  shown() {
    if (!this.all || !window.ctrlTab?.isOpen) this.begin();
    return this.all.slice(this.from, this.from + this.max());
  },

  max() {
    return window.ctrlTab?.maxTabPreviews ?? 7;
  },

  begin() {
    const tabs = (this.all = this.inOrder()), n = tabs.length, here = tabs.indexOf(gBrowser.selectedTab);
    this.cursor = n ? (here + 1) % n : 0;
    this.from = Math.max(0, Math.min(here, n - this.max()));
    this.from = this.fit(this.from);
  },

  fit(from) {
    const max = this.max();
    if (this.all.length <= max) return 0;
    if (this.cursor < from) return this.cursor;
    if (this.cursor >= from + max) return this.cursor - max + 1;
    return from;
  },

  step(C, by) {
    const n = this.all?.length;
    if (!n) return null;
    const i = C.previews.indexOf(C.selected);
    if (i >= 0) this.cursor = this.from + i; // (the pointer may have moved it)
    this.cursor = (this.cursor + by + n) % n;
    const from = this.fit(this.from);
    if (from !== this.from) {
      this.from = from;
      C.updatePreviews();
    }
    const j = this.cursor - this.from;
    if (C._selectedIndex === -1) C.previews[j]?.focus();
    else C._selectedIndex = j;
    return C.previews[j];
  },

  // This space's tabs in the sidebar's order, essentials first (asleep
  // ones too). (A tab with a glance open is its glance: that's what's
  // selected and shown for it.)
  inOrder() {
    const tabs = gBrowser.visibleTabs.filter(t => !t.closing && !t.hasAttribute("zen-empty-tab") && !t.hasAttribute("zen-glance-tab"));
    const essential = tabs.filter(t => t.hasAttribute("zen-essential"));
    return [...essential, ...tabs.filter(t => !essential.includes(t))].map(t => t.glanceTab ?? t);
  },


};

/* --- Groups that don't pin --------------------------------------------------
   Zen's folders pin the tabs you put in them: they stay when closed (Ctrl+W
   puts them to sleep), and a tab that wandered off gets marked to go back to
   its first page. Right-click a folder › Tabs act unpinned: Ctrl+W closes
   its tabs, a tab keeps the page it's on (no "back to its first page" mark),
   and the folder sits below the pinned tabs' separator, with the tabs that
   aren't pinned. Its tabs are still pinned for Firefox (Zen's folders only
   hold pinned tabs), so they come back at startup.
   "Groups that don't pin" off hides the choice. (0.11.2 also offered
   Firefox's own tab groups; they fought Zen's split views and spaces, and
   were taken out in 0.12.1: Firefox's setting comes back as it was.)
   Which folders act unpinned is kept in zenith.internal.unpinned-folders
   (folder ids, which Zen keeps across sessions). */
const UnpinnedGroups = {
  PREF: "zenith.plus.unpinned-groups", // "" folders · off
  KEY: "zenithUnpinnedFolder", // a tab's folder, in its session data
  OLD: "zenith.plus.loose-groups", // (0.11.1)
  FOLDERS: "zenith.internal.unpinned-folders",

  init() {
    Services.prefs.clearUserPref(this.OLD);
    if (Services.prefs.getStringPref(this.PREF, "") === "firefox") Services.prefs.clearUserPref(this.PREF);
    Bridge.apply("groups", { "browser.tabs.groups.enabled": null });
    const apply = () => this.mark();
    Services.prefs.addObserver(this.PREF, apply);
    onUnload(() => Services.prefs.removeObserver(this.PREF, apply));
    this.folderMenu();
    this.folderBehaviour();
    apply();
    window.ZenithGroups = this; // the tab manager, and tools/checks
  },

  get mode() {
    return Services.prefs.getStringPref(this.PREF, "") === "off" ? "off" : "folders";
  },

  // A folder whose tabs act unpinned.
  loose(g) {
    return !!g?.isZenFolder && g.hasAttribute("zenith-unpinned");
  },

  /* Zen's folders that don't pin. */

  get unpinned() {
    try {
      return new Set(JSON.parse(Services.prefs.getStringPref(this.FOLDERS, "[]")));
    } catch {
      return new Set();
    }
  },

  isUnpinned(folder) {
    return this.mode === "folders" && !!folder?.id && this.unpinned.has(folder.id);
  },

  setUnpinned(folder, on) {
    const ids = this.unpinned;
    if (on) ids.add(folder.id);
    else ids.delete(folder.id);
    Services.prefs.setStringPref(this.FOLDERS, JSON.stringify([...ids]));
    this.mark();
    // Its tabs keep the page they're on from now.
    if (on) for (const tab of folder.tabs ?? []) this.keepPage(tab);
  },

  // The folder a tab is in that acts unpinned (folders can nest).
  folderOf(tab) {
    for (let g = tab?.group; g; g = g.group) if (g.isZenFolder && this.isUnpinned(g)) return g;
    return null;
  },

  mark() {
    const ids = this.mode === "folders" ? this.unpinned : new Set();
    for (const f of document.querySelectorAll("zen-folder")) f.toggleAttribute("zenith-unpinned", ids.has(f.id));
    this.place();
    this.remember();
  },

  // Each tab in a folder (any folder: pinned ones too) carries the folder's
  // id in its session data ("~" first for one that acts unpinned), so a
  // closed one (Ctrl+Shift+T) comes back into its folder.
  remember() {
    clearTimeout(this.remembering);
    this.remembering = setTimeout(() => {
      for (const tab of gBrowser.tabs) {
        const loose = this.mode === "folders" && this.folderOf(tab);
        const folder = tab.group?.isZenFolder && !tab.hasAttribute("zen-empty-tab") ? `${loose ? "~" : ""}${tab.group.id}` : "";
        try {
          if ((SessionStore.getCustomTabValue(tab, this.KEY) || "") === folder) continue;
          if (folder) SessionStore.setCustomTabValue(tab, this.KEY, folder);
          else SessionStore.deleteCustomTabValue(tab, this.KEY);
        } catch {}
      }
    }, 200);
  },

  // A tab coming back from being closed: into its folder, if it's still
  // there; else, from a folder that acted unpinned, as the ordinary
  // unpinned tab it acted as.
  restore(tab) {
    let id = "";
    try {
      id = SessionStore.getCustomTabValue(tab, this.KEY) || "";
    } catch {}
    const loose = id.startsWith("~");
    id = id.replace(/^~/, "");
    if (!id) return;
    const folder = document.getElementById(id);
    if (folder?.isZenFolder && folder.isConnected) {
      if (tab.group === folder) return;
      const space = folder.getAttribute("zen-workspace-id");
      if (space && tab.getAttribute("zen-workspace-id") !== space) window.gZenWorkspaces?.moveTabsToWorkspace?.([tab], space);
      if (!tab.pinned) gBrowser.pinTab(tab);
      folder.addTabs([tab]);
    } else if (loose && tab.pinned && !tab.group) {
      gBrowser.unpinTab(tab);
      try {
        SessionStore.deleteCustomTabValue(tab, this.KEY);
      } catch {}
    }
  },

  // Top-level folders that act unpinned go just below the separator, the
  // rest above it (in their order). The separator is inside the pinned
  // container, so their tabs still come first, as pinned tabs must.
  place() {
    let moved = false;
    for (const box of document.querySelectorAll("zen-workspace")) {
      const pinned = box.pinnedTabsContainer, sep = pinned?.querySelector(":scope > .pinned-tabs-container-separator");
      if (!sep) continue;
      const folders = [...pinned.children].filter(c => c.localName === "zen-folder");
      let after = sep;
      for (const f of folders) {
        const below = !!(sep.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING);
        if (f.hasAttribute("zenith-unpinned")) {
          if (after.nextElementSibling !== f) {
            after.after(f);
            moved = true;
          }
          after = f;
        } else if (below) {
          sep.before(f);
          moved = true;
        }
      }
    }
    if (moved) gBrowser.tabContainer._invalidateCachedTabs?.();
  },

  placeSoon() {
    clearTimeout(this.placing);
    this.placing = setTimeout(() => this.place(), 150);
  },

  keepPage(tab) {
    if (!tab?.pinned || tab.hasAttribute("zen-essential")) return;
    try {
      window.gZenWindowSync?.setPinnedTabState?.(tab);
      window.gZenPinnedTabManager?.resetPinChangedUrl?.(tab);
    } catch {}
  },

  folderMenu() {
    const menu = document.getElementById("zenFolderActions");
    if (!menu) return;
    const item = document.createXULElement("menuitem");
    item.id = "zenith-folder-unpinned";
    item.setAttribute("type", "checkbox");
    item.setAttribute("label", "Tabs act unpinned");
    item.setAttribute("tooltiptext", "Ctrl+W closes them, and they keep the page they're on");
    menu.append(item);
    menu.addEventListener("popupshowing", e => {
      if (e.target !== menu) return;
      const node = menu.triggerNode ?? e.explicitOriginalTarget;
      this.menuFolder = node?.closest?.("zen-folder") ?? null;
      item.hidden = this.mode !== "folders" || !this.menuFolder || this.menuFolder.isLiveFolder;
      item.toggleAttribute("checked", this.isUnpinned(this.menuFolder));
    });
    item.addEventListener("command", () => {
      if (this.menuFolder) this.setUnpinned(this.menuFolder, !this.isUnpinned(this.menuFolder));
    });
  },

  folderBehaviour() {
    // A tab in such a folder that goes somewhere keeps going: its page
    // becomes the one it's on (after Zen has marked it changed).
    this.progress = {
      onLocationChange: (browser, progress) => {
        if (!progress?.isTopLevel) return;
        const tab = gBrowser.getTabForBrowser(browser);
        if (this.folderOf(tab)) setTimeout(() => this.keepPage(tab), 0);
      },
    };
    gBrowser.addTabsProgressListener(this.progress);
    // Ctrl+W closes it, before Zen's pinned-tab handling puts it to sleep.
    const close = document.getElementById("cmd_close");
    this.onClose = e => {
      const tabs = gBrowser.selectedTab?.multiselected ? gBrowser.selectedTabs : [gBrowser.selectedTab];
      if (!tabs.length || !tabs.every(t => this.folderOf(t))) return;
      e.stopImmediatePropagation();
      gBrowser.removeTabs(tabs);
    };
    close?.addEventListener("command", this.onClose, true);
    // Zen brings its folders back from the session after the window opens;
    // a folder dragged above or below the separator goes back to its side.
    const mark = () => this.mark();
    const soon = () => this.placeSoon();
    const grouped = () => this.remember();
    // (Restored from closed: wait for Zen to finish placing it.)
    const restoring = e => setTimeout(() => this.restore(e.target), 0);
    gBrowser.tabContainer.addEventListener("TabGrouped", grouped);
    gBrowser.tabContainer.addEventListener("TabUngrouped", grouped);
    gBrowser.tabContainer.addEventListener("SSTabRestoring", restoring);
    window.addEventListener("SSWindowRestored", mark);
    gBrowser.tabContainer.addEventListener("TabGroupCreate", mark);
    gBrowser.tabContainer.addEventListener("TabGroupMoved", soon);
    gBrowser.tabContainer.addEventListener("TabMove", soon);
    window.gZenWorkspaces?.promiseInitialized?.then(mark);
    onUnload(() => {
      gBrowser.removeTabsProgressListener(this.progress);
      close?.removeEventListener("command", this.onClose, true);
      window.removeEventListener("SSWindowRestored", mark);
      gBrowser.tabContainer.removeEventListener("TabGrouped", grouped);
      gBrowser.tabContainer.removeEventListener("TabUngrouped", grouped);
      gBrowser.tabContainer.removeEventListener("SSTabRestoring", restoring);
      gBrowser.tabContainer.removeEventListener("TabGroupCreate", mark);
      gBrowser.tabContainer.removeEventListener("TabGroupMoved", soon);
      gBrowser.tabContainer.removeEventListener("TabMove", soon);
    });
  },
};

/* --- Cookies: banners, rules, and a page for each site's ---------------------------
   Zenith › Cookies, and about:zenith-cookies (:cookies in the switcher):
     Banners   consent banners answered for you (plus/pages/cookies.sys.mjs:
               Reject pressed; a banner with no Reject hidden, if you like);
               sites left alone in zenith.plus.cookie-banners-skip.
     Policy    Firefox's own cookie setting, through the bridge (yours comes
               back with "Firefox's own"): cross-site cookies, trackers, or
               every cookie but the sites you allow.
     Keep      until they expire (Firefox's way) or until you close Zen,
               except the sites you allow: Firefox clears cookies and site
               data on closing, and only those (history, downloads, the
               cache and the rest are explicitly kept).
     Per site  Allow, Until you close Zen, Block, or as the policy says:
               Firefox's own cookie exceptions (Settings › Privacy shows
               them too); and deleting a site's cookies and data.
     Notices   the first time Zenith does something on a site (this run of
               Zen): a banner refused or hidden, or cookies blocked beyond
               what Firefox blocks on its own; each with Undo, which leaves
               that site alone (so no site stays broken by it).
   Firefox does the keeping and blocking; Zenith only sets it up. Nothing
   from private windows is kept, not even in the page's "lately". */
const Cookies = {
  BANNERS: "zenith.plus.cookie-banners", // "" reject (else hide) · reject · hide · off
  SKIP: "zenith.plus.cookie-banners-skip",
  POLICY: "zenith.plus.cookie-policy", // "" Firefox's own · cross · trackers · all
  KEEP: "zenith.plus.cookie-keep", // "" until they expire · session
  NOTICES: "zenith.plus.cookie-notices",
  URL: "about:zenith-cookies",
  RULES: { allow: Ci.nsIPermissionManager.ALLOW_ACTION, session: 8 /* ACCESS_SESSION */, block: Ci.nsIPermissionManager.DENY_ACTION },

  init() {
    this.register();
    const banners = () => this.banners();
    const policy = () => this.policy();
    Services.prefs.addObserver(this.BANNERS, banners);
    Services.prefs.addObserver(this.POLICY, policy);
    Services.prefs.addObserver(this.KEEP, policy);
    onUnload(() => {
      Services.prefs.removeObserver(this.BANNERS, banners);
      Services.prefs.removeObserver(this.POLICY, policy);
      Services.prefs.removeObserver(this.KEEP, policy);
    });
    banners();
    policy();
    // Cookies blocked beyond Firefox's own blocking: told, with Undo.
    this.blocking = { onContentBlockingEvent: (browser, webProgress, request, event) => webProgress?.isTopLevel !== false && this.blocked(browser, event) };
    gBrowser.addTabsProgressListener(this.blocking);
    onUnload(() => gBrowser.removeTabsProgressListener(this.blocking));
    const commandset = document.createXULElement("commandset");
    const command = document.createXULElement("command");
    command.id = "zenith-cookies-command";
    command.addEventListener("command", () => this.open());
    commandset.append(command);
    root.append(commandset);
    window.ZenithCookies = this; // the page, the switcher's :cookies, and tools/checks
  },

  // The banner answerer, in every page and frame (registered while it's on).
  banners() {
    if (Services.prefs.getStringPref(this.BANNERS, "") === "off" || Cookies.actorReady) return;
    Cookies.actorReady = (async () => {
      for (const d of ["../pages/", "zenith-pages/"]) {
        const url = new URL(`${d}cookies.sys.mjs`, import.meta.url).href;
        if (!(await fetch(url).then(r => r.ok, () => false))) continue;
        this.actorURL = url;
        try {
          ChromeUtils.registerWindowActor("ZenithCookies", {
            parent: { esModuleURI: url },
            child: { esModuleURI: url, events: { DOMContentLoaded: {}, pageshow: {} } },
            allFrames: true,
            matches: ["http://*/*", "https://*/*"],
            safeForUntrustedWebProcess: true,
          });
        } catch (e) {
          if (e.name !== "NotSupportedError") console.error("[Zenith] cookie banners", e); // (another window registered it)
        }
        return true;
      }
      console.error("[Zenith] cookie banners: plus/pages isn't there");
      return false;
    })();
  },

  // Firefox's own settings, through the bridge.
  policy() {
    const P = Services.prefs;
    const behaviour = { cross: 1, trackers: 4, all: 2 }[P.getStringPref(this.POLICY, "")] ?? null;
    Bridge.apply("cookie-policy", { "network.cookie.cookieBehavior": behaviour, "network.cookie.cookieBehavior.pbmode": behaviour });
    const session = P.getStringPref(this.KEEP, "") === "session";
    const v = on => (session ? on : null);
    // Cookies and site data cleared on closing, and nothing else.
    Bridge.apply("cookie-keep", {
      "privacy.sanitize.sanitizeOnShutdown": v(true),
      "privacy.clearOnShutdown_v2.cookiesAndStorage": v(true),
      "privacy.clearOnShutdown_v2.historyFormDataAndDownloads": v(false),
      "privacy.clearOnShutdown_v2.browsingHistoryAndDownloads": v(false),
      "privacy.clearOnShutdown_v2.formdata": v(false),
      "privacy.clearOnShutdown_v2.cache": v(false),
      "privacy.clearOnShutdown_v2.siteSettings": v(false),
      "privacy.clearOnShutdown.cookies": v(true),
      "privacy.clearOnShutdown.offlineApps": v(true),
      "privacy.clearOnShutdown.history": v(false),
      "privacy.clearOnShutdown.formdata": v(false),
      "privacy.clearOnShutdown.downloads": v(false),
      "privacy.clearOnShutdown.sessions": v(false),
      "privacy.clearOnShutdown.cache": v(false),
      "privacy.clearOnShutdown.siteSettings": v(false),
    });
  },

  /* Notices */

  // Told once per site and thing this run of Zen (shared by every window).
  async firstTime(site, what) {
    let told;
    try {
      told = ChromeUtils.importESModule(this.actorURL ?? new URL("../pages/cookies.sys.mjs", import.meta.url).href).told;
    } catch {
      told = Cookies.told ??= new Set();
    }
    const key = `${site} ${what}`;
    if (told.has(key)) return false;
    told.add(key);
    return true;
  },

  noticesOn() {
    return Services.prefs.getBoolPref(this.NOTICES, true);
  },

  // A banner answered (from the page's actor).
  async acted(browser, data, actor) {
    const site = this.site(data?.host);
    if (!site || !this.noticesOn() || !(await this.firstTime(site, data.how))) return;
    const rejected = data.how === "rejected", tool = data.tool && data.tool !== "banner" ? ` (${data.tool})` : "";
    notice({
      title: rejected ? `Cookies refused on ${site}` : `Cookie banner hidden on ${site}`,
      body: rejected ? `Zenith pressed Reject${tool}. Undo forgets that answer and leaves this site's banners to you.`
                     : `It had no Reject button${tool}. Undo shows it again and leaves this site's banners to you.`,
      actions: [
        { label: "Undo", run: () => this.undoBanner(browser, site, rejected, actor) },
        { label: "Cookies…", run: () => this.open(site) },
      ],
    });
  },

  async undoBanner(browser, site, rejected, actor) {
    this.setBannersLeftAlone(site, true);
    try {
      actor?.sendAsyncMessage?.("undo");
    } catch {}
    if (!rejected) return;
    // (The answer the site stored goes, so it asks again.)
    await this.remove(site);
    browser?.reload?.();
  },

  // Firefox told the tab cookies were blocked: beyond its own blocking (a
  // stricter policy of Zenith's), the first time on this site.
  async blocked(browser, event) {
    const F = Ci.nsIWebProgressListener;
    if (!this.noticesOn()) return;
    const kind = event & F.STATE_COOKIES_BLOCKED_ALL ? "all" : event & F.STATE_COOKIES_BLOCKED_FOREIGN ? "cross"
      : event & (F.STATE_COOKIES_BLOCKED_TRACKER | F.STATE_COOKIES_BLOCKED_SOCIALTRACKER) ? "trackers" : null;
    if (!kind) return;
    const site = this.site(browser?.currentURI?.host);
    if (!site || this.rules().get(site) === "allow" || !(await this.firstTime(site, kind))) return;
    notice({
      title: `Cookies blocked on ${site}`,
      body: kind === "all" ? "Every cookie is blocked except on the sites you allow. If this site doesn't work as it should, allow it."
        : kind === "cross" ? "Cookies from other sites are blocked here. If something on this site doesn't work (a login, a video), allow them."
        : "Trackers' cookies are blocked here. If something on this site doesn't work, allow them.",
      actions: [
        { label: "Allow on this site", run: () => this.allowHere(browser, site, kind) },
        { label: "Cookies…", run: () => this.open(site) },
      ],
    });
  },

  async allowHere(browser, site, kind) {
    if (kind === "all") this.setRule(site, "allow");
    else {
      try {
        const { ContentBlockingAllowList } = ChromeUtils.importESModule("resource://gre/modules/ContentBlockingAllowList.sys.mjs");
        ContentBlockingAllowList.add(browser);
      } catch {
        this.setRule(site, "allow");
      }
    }
    browser?.reload?.();
  },

  /* Sites */

  site(host) {
    host = (host || "").replace(/^\./, "");
    try {
      return Services.eTLD.getBaseDomainFromHost(host);
    } catch {
      return host;
    }
  },

  // Every site with cookies: { site, count, rule }, most cookies first.
  sites() {
    const by = new Map();
    for (const c of Services.cookies.cookies) {
      if (c.originAttributes?.privateBrowsingId) continue;
      const site = this.site(c.host);
      const e = by.get(site) ?? { site, count: 0 };
      e.count++;
      by.set(site, e);
    }
    const rules = this.rules();
    for (const site of rules.keys()) if (!by.has(site)) by.set(site, { site, count: 0 });
    return [...by.values()].map(e => ({ ...e, rule: rules.get(e.site) ?? "" })).sort((a, b) => b.count - a.count || a.site.localeCompare(b.site));
  },

  // The rule each site has: allow · session · block.
  rules() {
    const names = new Map(Object.entries(this.RULES).map(([k, v]) => [v, k]));
    const out = new Map();
    for (const p of Services.perms.getAllByTypes(["cookie"])) {
      const name = names.get(p.capability);
      if (name) out.set(this.site(p.principal.host), name);
    }
    return out;
  },

  // A site's rule (both http and https, which covers its subdomains), or
  // none: as the policy says.
  setRule(site, rule) {
    for (const scheme of ["https", "http"]) {
      const principal = Services.scriptSecurityManager.createContentPrincipalFromOrigin(`${scheme}://${site}`);
      Services.perms.removeFromPrincipal(principal, "cookie");
      if (this.RULES[rule] != null) Services.perms.addFromPrincipal(principal, "cookie", this.RULES[rule]);
    }
  },

  // A site's cookies and the data it keeps (as Firefox's "Clear cookies
  // and site data").
  remove(site) {
    try {
      const { told } = ChromeUtils.importESModule(this.actorURL ?? new URL("../pages/cookies.sys.mjs", import.meta.url).href);
      for (const key of [...told]) if (key.startsWith(`${site} `)) told.delete(key);
    } catch {}
    for (const key of [...(Cookies.told ?? [])]) if (key.startsWith(`${site} `)) Cookies.told.delete(key);
    const flags = Ci.nsIClearDataService.CLEAR_COOKIES | Ci.nsIClearDataService.CLEAR_DOM_STORAGES |
                  (Ci.nsIClearDataService.CLEAR_COOKIE_BANNER_EXECUTED_RECORD ?? 0);
    return new Promise(resolve => {
      const done = { onDataDeleted: () => resolve(true) };
      try {
        if (Services.clearData.deleteDataFromSite) Services.clearData.deleteDataFromSite(site, {}, true, flags, done);
        else Services.clearData.deleteDataFromBaseDomain(site, true, flags, done);
      } catch (e) {
        console.error("[Zenith] deleting a site's cookies", e);
        resolve(false);
      }
    });
  },

  bannersLeftAlone(site) {
    const list = Services.prefs.getStringPref(this.SKIP, "").split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
    return list.includes(site);
  },

  setBannersLeftAlone(site, on) {
    const list = new Set(Services.prefs.getStringPref(this.SKIP, "").split(/[\s,]+/).map(s => s.trim()).filter(Boolean));
    if (on) list.add(site);
    else list.delete(site);
    Services.prefs.setStringPref(this.SKIP, [...list].join(", "));
  },

  // What the banner answerer did lately (this run of Zen).
  async lately() {
    await Cookies.actorReady;
    try {
      return this.actorURL ? ChromeUtils.importESModule(this.actorURL).lately() : [];
    } catch {
      return [];
    }
  },

  /* The page */

  register() {
    const { NetUtil } = ChromeUtils.importESModule("resource://gre/modules/NetUtil.sys.mjs");
    const read = url => {
      const stream = NetUtil.newChannel({ uri: url, loadUsingSystemPrincipal: true }).open();
      try {
        return NetUtil.readInputStreamToString(stream, stream.available(), { charset: "UTF-8" });
      } finally {
        stream.close();
      }
    };
    for (const d of ["../pages/", "zenith-pages/"]) {
      try {
        const url = new URL(`${d}cookies.html`, import.meta.url).href;
        const about = ChromeUtils.importESModule(new URL(`${d}about.sys.mjs`, import.meta.url).href);
        about.register("zenith-cookies", url, read(url));
        about.revive("zenith-cookies");
        return true;
      } catch {}
    }
    console.error("[Zenith] about:zenith-cookies: plus/pages isn't there");
    return false;
  },

  // The page, open at the site you're on.
  open() {
    const host = gBrowser.selectedBrowser?.currentURI;
    const site = /^https?$/.test(host?.scheme ?? "") ? this.site(host.host) : "";
    const url = this.URL + (site ? `?site=${encodeURIComponent(site)}` : "");
    const tab = gBrowser.visibleTabs.find(t => t.linkedBrowser?.currentURI?.spec?.startsWith(this.URL));
    if (tab) {
      tab.linkedBrowser.loadURI(Services.io.newURI(url), { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
      gBrowser.selectedTab = tab;
    } else {
      openTrustedLinkIn(url, "tab");
    }
  },
};

/* --- Split views: drag a tab, or the whole split --------------------------------
   In the sidebar, dragging one of a split view's tabs moves only that tab:
   onto another tab of the same split, the two swap places (in the split
   too); onto another split's tab, it joins that split; onto a loose tab
   (not in a folder), it leaves its split and goes before or after it.
   What letting go would do shows as you drag (the tab or split outlined,
   or a line). Escape cancels. A loose tab dragged onto a split's tab
   joins the split (anywhere on it). Pressing on a split's left edge (it
   lights up on hover) drags the whole split, before or after a loose tab
   or another split.
   The tab is moved with the pointer here, not with the browser's
   drag-and-drop: Zen's own drag would take the whole split, and nothing
   of Zen's sidebar is touched. */
const SplitReorder = {
  TYPE: "application/x-moz-tabbrowser-tab",
  EDGE: 10,

  init() {
    const tabOf = n => (n?.nodeType === Node.TEXT_NODE ? n.parentElement : n)?.closest?.("tab.tabbrowser-tab") ?? null;
    const down = e => {
      this.press = null;
      if (e.button !== 0 || e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return;
      const group = this.split(e.target?.closest?.("tab-group")), tab = tabOf(e.target) ?? group?.tabs[0];
      if (!group || !gBrowser.tabContainer.contains(group)) return;
      const whole = e.clientX - group.getBoundingClientRect().left < this.EDGE;
      this.press = { tab, group, whole, x: e.screenX, y: e.screenY };
    };
    const move = e => {
      const p = this.press;
      if (!p) return;
      if (!(e.buttons & 1)) return this.endDrag();
      if (!this.drag) {
        if (Math.hypot(e.screenX - p.x, e.screenY - p.y) < 6) return;
        this.drag = { tab: p.tab, group: p.group, whole: p.whole, node: p.whole ? p.group : p.tab };
        root.setAttribute("zenith-split-dragging", "true");
        this.drag.node.setAttribute("zenith-split-moving", "true");
      }
      const at = document.elementFromPoint(e.clientX, e.clientY);
      this.mark(this.drag.whole ? this.whatWhole(this.drag.group, at, e) : this.whatDrop(this.drag.tab, this.targetOf(at), e, true));
      root.toggleAttribute("zenith-split-nowhere", !this.marked);
      this.ghost(e);
    };
    const up = e => {
      this.press = null;
      if (!this.drag) return;
      const what = this.marked;
      this.endDrag();
      // (The click this release makes goes nowhere.)
      window.addEventListener("click", c => (c.preventDefault(), c.stopPropagation()), { capture: true, once: true });
      if (what) this.apply(what);
    };
    const key = e => e.key === "Escape" && this.drag && (e.preventDefault(), this.endDrag());
    // The browser's drag of a split's tab (and so Zen's of the whole split)
    // doesn't start: the pointer moves it here.
    const start = e => {
      if (!this.press) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    // Zen's drag of a loose tab, over a split's tab: it joins the split.
    const over = e => {
      if (this.drag) return;
      const dragged = e.dataTransfer?.mozGetDataAt?.(this.TYPE, 0);
      if (!dragged?.isConnected || !(dragged instanceof XULElement)) return this.mark(null);
      const what = this.whatDrop(dragged, this.targetOf(e.target), e, false);
      this.mark(what);
      if (!what) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    };
    const drop = e => {
      if (this.drag || !this.marked) return;
      const what = this.marked;
      this.mark(null);
      e.preventDefault();
      e.stopImmediatePropagation();
      this.apply(what);
    };
    const end = () => !this.drag && this.mark(null);
    const listeners = [["mousedown", down], ["mousemove", move], ["mouseup", up], ["keydown", key], ["dragstart", start],
                       ["dragover", over], ["drop", drop], ["dragend", end]];
    for (const [type, fn] of listeners) window.addEventListener(type, fn, true);
    onUnload(() => {
      for (const [type, fn] of listeners) window.removeEventListener(type, fn, true);
    });
    window.ZenithSplitReorder = this; // for tools/checks
  },

  split(group) {
    return group?.hasAttribute?.("split-view-group") ? group : null;
  },

  // What's on the move, under the pointer: the tab (its icon and title) or
  // the split's tabs, as Zen shows a tab it drags.
  ghost(e) {
    if (!this.ghostNode) {
      const g = (this.ghostNode = el("div", { id: "zenith-split-ghost" }));
      g.toggleAttribute("whole", !!this.drag.whole);
      for (const t of this.drag.whole ? this.drag.group.tabs : [this.drag.tab]) {
        const chip = el("div", { class: "chip" });
        const icon = el("img", { class: "icon", alt: "" });
        const src = t.getAttribute("image") || t.querySelector(".tab-icon-image")?.src;
        if (src) icon.src = src;
        else icon.setAttribute("blank", "true");
        const label = el("span", { class: "label" });
        label.textContent = t.label;
        chip.append(icon, label);
        g.append(chip);
      }
      (document.getElementById("zen-main-app-wrapper") ?? document.body).append(g);
    }
    this.ghostNode.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 10}px)`;
  },

  // The tab under the pointer; between a split's tabs, its first one.
  targetOf(node) {
    if (node?.nodeType === Node.TEXT_NODE) node = node.parentElement;
    return node?.closest?.("tab.tabbrowser-tab") ?? this.split(node?.closest?.("tab-group"))?.tabs[0] ?? null;
  },

  // The whole split: before or after a loose tab or another split (as
  // pinned as it is; not among the essentials or in a folder).
  whatWhole(group, node, e) {
    const tab = this.targetOf(node);
    if (!tab || group.contains(tab) || tab.hasAttribute("zen-essential") || tab.hasAttribute("zen-glance-tab") ||
        tab.hasAttribute("zen-empty-tab") || tab.pinned !== group.tabs[0]?.pinned) return null;
    const target = this.split(tab.group) ?? (tab.group ? null : tab);
    if (!target) return null;
    const r = target.getBoundingClientRect();
    return { kind: e.clientY < r.top + r.height / 2 ? "before" : "after", whole: true, tab: group, target, node: target };
  },

  endDrag() {
    this.mark(null);
    this.drag?.node.removeAttribute("zenith-split-moving");
    root.removeAttribute("zenith-split-dragging");
    root.removeAttribute("zenith-split-nowhere");
    this.ghostNode?.remove();
    this.ghostNode = null;
    this.drag = null;
    this.press = null;
  },

  // What letting go here would do: swap (same split), join (another
  // split; a loose tab only, or one of a split), or place it before/after
  // a loose tab (leaving its split); null: nothing.
  whatDrop(tab, target, e, ours) {
    if (!target || target === tab || target.hasAttribute("zen-glance-tab") || target.hasAttribute("zen-empty-tab")) return null;
    const mine = this.split(tab.group), theirs = this.split(target.group);
    if (mine && mine === theirs) return { kind: "swap", tab, target, node: target };
    if (theirs) {
      const full = theirs.tabs.length >= (window.gZenViewSplitter?.MAX_TABS ?? 4);
      const movable = mine || (!tab.group && !tab.hasAttribute("zen-essential") && tab.pinned === target.pinned);
      return full || !movable ? null : { kind: "join", tab, target, node: theirs };
    }
    if (!ours || target.group || target.hasAttribute("zen-essential")) return null;
    const r = target.getBoundingClientRect();
    return { kind: e.clientY < r.top + r.height / 2 ? "before" : "after", tab, target, node: target };
  },

  mark(what) {
    if (this.marked?.node === what?.node && this.marked?.kind === what?.kind) return;
    this.marked?.node.removeAttribute(`zenith-split-${this.marked.kind}`);
    this.marked = what;
    what?.node.setAttribute(`zenith-split-${what.kind}`, "true");
  },

  apply({ kind, tab, target, whole }) {
    const S = window.gZenViewSplitter;
    if (!S) return;
    try {
      if (whole) {
        if (kind === "before") gBrowser.moveTabBefore(tab, target);
        else gBrowser.moveTabAfter(tab, target);
        return;
      }
      if (kind === "swap") return this.swap(tab, target);
      if (this.split(tab.group)) S.removeTabFromGroup(tab);
      if (kind === "join") {
        S.splitTabs([target, tab], undefined, -1, { activate: false });
        // (Zen adds it to the layout but only draws it when the split is
        // shown again: drawn now, or the panes overlap.)
        NewTabBelow.redraw(target);
        return;
      }
      // Beside a loose tab, as it is: pinned or not.
      if (target.pinned && !tab.pinned) gBrowser.pinTab(tab);
      else if (!target.pinned && tab.pinned) gBrowser.unpinTab(tab);
      if (kind === "before") gBrowser.moveTabBefore(tab, target);
      else gBrowser.moveTabAfter(tab, target);
      gBrowser.selectedTab = tab;
    } catch (e) {
      console.error("[Zenith] split view: moving a tab", e);
    }
  },

  swap(a, b) {
    const S = window.gZenViewSplitter;
    const data = S?._data?.find(d => d.tabs.includes(a) && d.tabs.includes(b));
    const na = S?.getSplitNodeFromTab?.(a), nb = S?.getSplitNodeFromTab?.(b);
    if (!data || !na || !nb) return false;
    S.swapNodes(na, nb);
    const i = data.tabs.indexOf(a), j = data.tabs.indexOf(b);
    [data.tabs[i], data.tabs[j]] = [data.tabs[j], data.tabs[i]];
    S.applyGridLayout(data.layoutTree);
    const marker = document.createXULElement("box");
    a.before(marker);
    b.before(a);
    marker.replaceWith(b);
    gBrowser.tabContainer._invalidateCachedTabs?.();
    // (Zen saves split views with the session.)
    try {
      S.saveState?.();
    } catch {}
    return true;
  },
};

/* --- Split views: one pane fills the view (Alt+F), and back -------------------
   For a moment's attention, as a tiling window manager's monocle: the pane
   of the tab you're on fills the split's room, the others wait behind it.
   Only how it looks: the tabs stay in their split, nothing moves or
   reloads. Alt+F again, or a tab outside the split, and the split is as
   it was; another tab of the split takes the room instead. */
const SplitSolo = {
  PREF: "zenith.plus.split-solo",

  init() {
    const commandset = document.createXULElement("commandset");
    const command = document.createXULElement("command");
    command.id = "zenith-split-solo-command";
    // (In the scroller, Alt+F is niri's: the column takes the whole view.)
    command.addEventListener("command", () => (Layouts.of() === "scroller" && Layouts.maximize()) || this.toggle());
    commandset.append(command);
    const keyset = document.createXULElement("keyset");
    const key = document.createXULElement("key");
    key.id = "zenith-split-solo-key";
    key.setAttribute("modifiers", "alt");
    key.setAttribute("key", "F");
    key.setAttribute("reserved", "true");
    key.setAttribute("command", "zenith-split-solo-command");
    keyset.append(key);
    root.append(commandset, keyset);
    const watch = () => {
      const on = Services.prefs.getBoolPref(this.PREF, true);
      key.toggleAttribute("disabled", !on);
      if (!on) this.off();
    };
    const select = () => this.follow();
    Services.prefs.addObserver(this.PREF, watch);
    gBrowser.tabContainer.addEventListener("TabSelect", select);
    // Zen's layout keys (Ctrl+Alt+G/V/H) on a split: its layout only. Zen's
    // own also takes the next tab in the sidebar into the split (past the
    // end, the first one: an essential).
    const S = window.gZenViewSplitter, layout = S?.toggleShortcut;
    if (layout) {
      S.toggleShortcut = function (gridType) {
        const tab = gBrowser.selectedTab, data = gridType !== "unsplit" && !tab?.multiselected ? this._data?.find(d => d.tabs.includes(tab)) : null;
        if (!data) return layout.call(this, gridType);
        try {
          data.gridType = gridType;
          data.layoutTree = this.calculateLayoutTree(data.tabs, gridType);
          this.applyGridLayout(data.layoutTree);
          this.saveState?.();
        } catch (e) {
          console.error("[Zenith] split view: layout", e);
        }
      };
    }
    onUnload(() => {
      if (layout) S.toggleShortcut = layout;
      Services.prefs.removeObserver(this.PREF, watch);
      gBrowser.tabContainer.removeEventListener("TabSelect", select);
      this.off();
      commandset.remove();
      keyset.remove();
    });
    watch();
    window.ZenithSplitSolo = this; // for tools/checks
  },

  split(tab) {
    const g = tab?.group;
    return g?.hasAttribute?.("split-view-group") ? g : null;
  },

  toggle(on = !this.group) {
    if (!on) return this.off();
    const tab = gBrowser.selectedTab, group = this.split(tab);
    if (!group) return hint("Alt+F fills the view with one pane of a split view");
    this.group = group;
    this.mark(tab);
  },

  mark(tab) {
    const panels = gBrowser.tabpanels;
    for (const n of panels.querySelectorAll("[zenith-split-solo]")) n.removeAttribute("zenith-split-solo");
    tab.linkedBrowser?.closest(".browserSidebarContainer")?.setAttribute("zenith-split-solo", "true");
    panels.setAttribute("zenith-solo", "true");
    tab.linkedBrowser?.focus();
  },

  off() {
    this.group = null;
    const panels = gBrowser.tabpanels;
    panels?.removeAttribute("zenith-solo");
    for (const n of panels?.querySelectorAll("[zenith-split-solo]") ?? []) n.removeAttribute("zenith-split-solo");
  },

  follow() {
    if (!this.group) return;
    const tab = gBrowser.selectedTab;
    if (this.split(tab) === this.group) this.mark(tab);
    else this.off();
  },
};

/* --- New Tab Below and a new pane in a split ------------------------------------
   New Tab Below (a tab's right-click menu) opens as Zen's own new tab does
   (the address bar, as Ctrl+T, when Zen replaces the new-tab page) and the
   tab you open goes right below; on a split's tab it joins the split, next
   to it (if the split has room; else below the split). Zen's "New empty
   split" (Alt+T, say) is turned off on a split's tab: here it adds a pane
   to that split the same way. Either way the split is drawn at once. */
const NewTabBelow = {
  init() {
    const S = window.gZenViewSplitter;
    const orig = gBrowser.addAdjacentNewTab;
    const self = this;
    if (orig) {
      gBrowser.addAdjacentNewTab = function (tab) {
        const data = self.splitOf(tab), room = data && data.tabs.length < (S?.MAX_TABS ?? 4);
        if (Services.prefs.getBoolPref("zen.urlbar.replace-newtab", true) && window.BrowserCommands?.openTab) {
          self.watch(made => (room ? self.join(made, tab) : self.place(made, data ? tab.group : tab)));
          return BrowserCommands.openTab();
        }
        if (!data) return orig.call(this, tab);
        const t = this.addTrustedTab(window.BROWSER_NEW_TAB_URL, { userContextId: tab.userContextId, focusUrlBar: true });
        if (room) self.join(t, tab);
        else self.place(t, tab.group);
        return t;
      };
      onUnload(() => (gBrowser.addAdjacentNewTab = orig));
    }
    // Zen's new empty split, on a split's tab: a new pane in it.
    const empty = S?.createEmptySplit, cmd = document.getElementById("cmd_zenNewEmptySplit");
    if (empty && cmd) {
      S.createEmptySplit = function (side) {
        const tab = gBrowser.selectedTab, data = self.splitOf(tab);
        if (!data) return empty.call(this, side);
        if (data.tabs.length >= (this.MAX_TABS ?? 4)) return window.gZenUIManager?.showToast?.("zen-split-view-limit-toast");
        self.watch(made => self.join(made, tab));
        return BrowserCommands.openTab();
      };
      const enable = () => {
        const t = gBrowser.selectedTab;
        if (cmd.hasAttribute("disabled") && t?.splitView && !t.hasAttribute("zen-empty-tab") && (self.splitOf(t)?.tabs.length ?? 4) < (S.MAX_TABS ?? 4)) cmd.removeAttribute("disabled");
      };
      const observer = new MutationObserver(enable);
      observer.observe(cmd, { attributes: true, attributeFilter: ["disabled"] });
      enable();
      onUnload(() => {
        observer.disconnect();
        S.createEmptySplit = empty;
      });
    }
    // Closing a split's tab you're on (Ctrl+W): another tab of that split is
    // selected, so the split stays on screen.
    const blur = gBrowser._findTabToBlurTo;
    if (blur) {
      gBrowser._findTabToBlurTo = function (tab, ...rest) {
        // (Never one the caller rules out: Firefox's unloading rules out a
        // split's other tabs and every tab already asleep.)
        const exclude = Array.isArray(rest[0]) ? rest[0] : [];
        const data = self.splitOf(tab), others = data?.tabs.filter(t => t !== tab && !t.closing && !exclude.includes(t)) ?? [];
        if (others.length) {
          const i = data.tabs.indexOf(tab);
          return data.tabs.slice(i + 1).find(t => others.includes(t)) ?? others.at(-1);
        }
        return blur.call(this, tab, ...rest);
      };
      onUnload(() => (gBrowser._findTabToBlurTo = blur));
    }
    // Any new tab while you're on a split's tab becomes a tile of that split
    // (docs/reference.md §5): Ctrl+T (the address bar), a link to a new tab,
    // window.open. Background ones too, unless Shell › Background links in
    // a split says they stay tabs. Past the split's limit: a normal tab.
    const open = window.BrowserCommands?.openTab;
    if (open) {
      BrowserCommands.openTab = function (...args) {
        const anchor = gBrowser.selectedTab;
        if (self.splitOf(anchor) && !self.unwatch) self.watch(made => self.grow(made, anchor, true));
        return open.apply(this, args);
      };
      onUnload(() => (BrowserCommands.openTab = open));
    }
    const opened = e => {
      const tab = e.target, anchor = gBrowser.selectedTab;
      if (self.unwatch || !self.splitOf(anchor) || !window.gZenWorkspaces?._hasInitializedTabsStrip) return;
      Promise.resolve().then(() => self.grow(tab, anchor, gBrowser.selectedTab === tab));
    };
    gBrowser.tabContainer.addEventListener("TabOpen", opened);
    onUnload(() => gBrowser.tabContainer.removeEventListener("TabOpen", opened));
    window.ZenithNewTabBelow = this; // for tools/checks
  },

  grow(tab, anchor, shown) {
    const S = window.gZenViewSplitter, data = this.splitOf(anchor);
    // (A strip takes every new tab itself, as niri places it: Layouts.)
    if (data?.zenithStrip) return;
    if (!tab?.isConnected || !data || this.splitOf(tab) || tab.pinned || tab.hasAttribute("zen-essential") || tab.hasAttribute("zen-glance-tab") || tab.hasAttribute("zen-empty-tab")) return;
    if (!shown && Services.prefs.getStringPref("zenith.shell.split-background", "") === "tab") return;
    if (data.tabs.length >= (S?.MAX_TABS ?? 4)) return;
    this.join(tab, anchor);
    if (!shown && gBrowser.selectedTab === tab) gBrowser.selectedTab = anchor;
  },

  splitOf(tab) {
    return tab ? window.gZenViewSplitter?._data?.find(d => d.tabs.includes(tab)) ?? null : null;
  },

  // Drawn now (Zen only redraws a split when it's shown again).
  redraw(tab) {
    const S = window.gZenViewSplitter, data = this.splitOf(tab);
    if (!S || !data) return;
    if (data.tabs.includes(gBrowser.selectedTab)) S.activateSplitView(data, true);
    else S.applyGridLayout(data.layoutTree);
  },

  // Into the split of `anchor`, beside it (as Zenith Shell places a new
  // tile), and shown: at once, so it's never drawn alone first (0.15.1: it
  // used to be moved in a moment later, which flashed).
  join(tab, anchor) {
    if (!tab?.isConnected || !anchor?.isConnected) return;
    Tiler.insert(tab, anchor);
  },

  place(tab, after) {
    try {
      if (!after?.isConnected || !tab?.isConnected) return;
      // (Zen opens a new tab next to yours: in a split, into the split.)
      if (tab.group?.hasAttribute?.("split-view-group") && tab.group !== after) window.gZenViewSplitter?.removeTabFromGroup?.(tab);
      gBrowser.moveTabAfter(tab, after);
    } catch (e) {
      console.error("[Zenith] new tab below", e);
    }
  },

  // The address bar (or a new tab page) is up: the tab it opens (a new one,
  // or Zen's empty tab made a real one) goes where `done` puts it, as it
  // opens: before the next frame, so it's never drawn on its own first.
  // Nothing opened (the address bar closed, or two minutes): nothing moves.
  watch(done) {
    this.unwatch?.();
    const empty = document.querySelector("tab[zen-empty-tab]"), since = Date.now();
    let over = false;
    const finish = () => {
      over = true;
      gBrowser.tabContainer.removeEventListener("TabOpen", opened);
      changed.disconnect();
      clearInterval(idle);
      this.unwatch = null;
    };
    // (A microtask: after Firefox has added and selected it, before it's drawn.)
    const take = tab => {
      if (over) return;
      finish();
      Promise.resolve().then(() => done(tab));
    };
    const opened = e => !e.target.hasAttribute("zen-empty-tab") && take(e.target);
    const changed = new MutationObserver(() => empty && !empty.hasAttribute("zen-empty-tab") && take(empty));
    if (empty) changed.observe(empty, { attributes: true, attributeFilter: ["zen-empty-tab"] });
    gBrowser.tabContainer.addEventListener("TabOpen", opened);
    const idle = setInterval(() => {
      const typing = gURLBar.focused || gURLBar.view?.isOpen;
      if ((!typing && Date.now() - since > 800) || Date.now() - since > 120000) finish();
    }, 400);
    this.unwatch = finish;
  },
};

/* --- Where a new tab opens (Tabs › Where a new tab opens) ---------------------------
   A tab you open goes at the top of the space's tabs, at the bottom, or just
   above or below the one you're on (left or right of it in a bar). Synced
   with Zen's own: its new tab button at the top puts new tabs at the top,
   and Firefox's "after the current tab". A link opened from a page goes
   right after it (Firefox's); in a split, a new tile (NewTabBelow); in the
   scroller, a column right of yours (Layouts). */
const NewTabPlace = {
  PREF: "zenith.tabs.new-tab", // start · end · before · after
  TOP: "zen.view.show-newtab-button-top",
  AFTER: "browser.tabs.insertAfterCurrent",

  where() {
    const v = Services.prefs.getStringPref(this.PREF, "");
    return ["start", "end", "before", "after"].includes(v) ? v : "start";
  },

  init() {
    const P = Services.prefs;
    // (Not chosen yet: what Zen does now.)
    if (!P.prefHasUserValue(this.PREF)) P.setStringPref(this.PREF, P.getBoolPref(this.TOP, true) ? "start" : "end");
    const toZen = () => {
      const w = this.where();
      if ((w === "start" || w === "end") && P.getBoolPref(this.TOP, true) !== (w === "start")) P.setBoolPref(this.TOP, w === "start");
      if (P.getBoolPref(this.AFTER, false) !== (w === "after")) P.setBoolPref(this.AFTER, w === "after");
    };
    // (Zen's own changed in its settings: ours follows.)
    const fromZen = () => {
      const w = this.where(), top = P.getBoolPref(this.TOP, true);
      if ((w === "start" || w === "end") && top !== (w === "start")) P.setStringPref(this.PREF, top ? "start" : "end");
    };
    toZen();
    P.addObserver(this.PREF, toZen);
    P.addObserver(this.TOP, fromZen);
    const opened = e => {
      const tab = e.target, from = gBrowser.selectedTab;
      if (tab.openerTab || tab.pinned || tab.hasAttribute("zen-essential") || tab.hasAttribute("zen-glance-tab") || tab.hasAttribute("zen-empty-tab")) return;
      if (Layouts.strip() || NewTabBelow.splitOf(from)) return;
      // (After Zen has put it in its space.)
      setTimeout(() => this.place(tab, from), 0);
    };
    gBrowser.tabContainer.addEventListener("TabOpen", opened);
    onUnload(() => {
      P.removeObserver(this.PREF, toZen);
      P.removeObserver(this.TOP, fromZen);
      gBrowser.tabContainer.removeEventListener("TabOpen", opened);
    });
  },

  place(tab, from) {
    if (!tab.isConnected || tab.closing || tab.pinned || tab.group || Tiler.data(tab)) return;
    const space = tab.getAttribute("zen-workspace-id");
    const list = gBrowser.visibleTabs.filter(t => t !== tab && !t.pinned && !t.hasAttribute("zen-essential") && !t.hasAttribute("zen-glance-tab") &&
      !t.hasAttribute("zen-empty-tab") && t.getAttribute("zen-workspace-id") === space);
    if (!list.length) return;
    // (A folder or a split moves as one: beside it, not into it.)
    const whole = t => t.group ?? t, w = this.where();
    if (w === "start") gBrowser.moveTabBefore(tab, whole(list[0]));
    else if (w === "end") gBrowser.moveTabAfter(tab, whole(list.at(-1)));
    else if (list.includes(from)) {
      if (w === "before") gBrowser.moveTabBefore(tab, whole(from));
      else gBrowser.moveTabAfter(tab, whole(from));
    }
  },
};

/* --- Zenith Shell: i3's keys and tiling, with Alt -------------------------------
   The browser as a tiling window manager (DESIGN.md, "Zenith Shell"): a
   space is a workspace, a tab a window, Zen's split view the tiling tree.
   The keys are sway's (i3 with hjkl), Alt standing in for the Windows key,
   and matched by where the key is (event.code): Alt+1 works on AZERTY,
   Alt+; is the key right of L on any layout. One listener, in the capture
   phase, sees a key before the page does (tools/checks/r77); a key the
   Shell doesn't have costs a Map lookup. Alt+P (passthrough), or a site on
   the passthrough list, gives the page its Alt keys back. Keys are changed
   on Zenith's page (Tiling and keys › Keys), kept as one setting of the changes.
   The mouse: Alt+Shift+click a link opens it as a tile (the page's half is
   in plus/pages/peek-link.sys.mjs); Alt+drag a tile onto another swaps
   them, onto one's edge moves it there; Alt+right-drag resizes; Alt+wheel
   walks the spaces (Firefox's own Alt+wheel step back is set to nothing
   through the Bridge while that's on: r79). */
const SHELL = {
  ON: "zenith.shell.keys",
  BINDINGS: "zenith.shell.bindings",
  SITES: "zenith.shell.passthrough-sites",
  MOUSE: "zenith.shell.mouse",
  WHEEL: "zenith.shell.wheel",
  FOLLOW: "zenith.shell.follow-mouse",
  NEW_TILE: "zenith.shell.new-tile",
  TILES: "zenith.shell.tiles",
};

const ShellKeys = {
  // name · default · what it does · group · works with the Shell's keys off
  LIST: [
    ["focus-left", "Alt+KeyH", "Focus the tile to the left (past the edge: the tab before)", "Tiles"],
    ["focus-down", "Alt+KeyJ", "Focus the tile below (past the edge: the next tab)", "Tiles"],
    ["focus-up", "Alt+KeyK", "Focus the tile above (past the edge: the tab before)", "Tiles"],
    ["focus-right", "Alt+KeyL", "Focus the tile to the right (past the edge: the next tab)", "Tiles"],
    ["move-left", "Alt+Shift+KeyH", "Move the tile left (past the edge: out of the split)", "Tiles"],
    ["move-down", "Alt+Shift+KeyJ", "Move the tile down (past the edge: out of the split)", "Tiles"],
    ["move-up", "Alt+Shift+KeyK", "Move the tile up (past the edge: out of the split)", "Tiles"],
    ["move-right", "Alt+Shift+KeyL", "Move the tile right (past the edge: out of the split)", "Tiles"],
    ["new-tile", "Alt+Shift+Enter", "A new tile beside this one", "Tiles"],
    ["split-right", "Alt+KeyB", "The next tile goes to the right", "Tiles"],
    ["split-below", "Alt+KeyV", "The next tile goes below", "Tiles"],
    ["flip", "Alt+KeyE", "Flip the split's direction", "Tiles"],
    ["resize", "Alt+KeyR", "Resize mode (hjkl or arrows, = to even out, Esc)", "Tiles"],
    ["layout", "Alt+KeyY", "The space's next layout (dwindle, master, scroller, monocle)", "Tiles"],
    ["layout-back", "Alt+Shift+KeyY", "The space's layout before (monocle, scroller, master, dwindle)", "Tiles"],
    ["layout-action", "Alt+KeyM", "Master: the tile becomes the master · Scroller: the column's next width", "Tiles"],
    ["consume-left", "Alt+BracketLeft", "Scroller: the tile joins the column on its left (stacked: leaves its column)", "Tiles"],
    ["consume-right", "Alt+BracketRight", "Scroller: the tile joins the column on its right (stacked: leaves its column)", "Tiles"],
    ["consume", "Alt+Comma", "Scroller: the next column's top tile joins this column", "Tiles"],
    ["expel", "Alt+Period", "Scroller: this column's bottom tile becomes a column of its own", "Tiles"],
    ["centre", "Alt+KeyC", "Scroller: the column you're on in the middle", "Tiles"],
    // (No key unless you give one: Ctrl+Alt+H is Zen's split, and Ctrl+Alt
    // is AltGr on many layouts.)
    ["scroll-left", "", "Scroll the page left", "Pages"],
    ["scroll-down", "", "Scroll the page down", "Pages"],
    ["scroll-up", "", "Scroll the page up", "Pages"],
    ["scroll-right", "", "Scroll the page right", "Pages"],
    ["new-tab", "Alt+Enter", "New tab", "Tabs"],
    ["close", "Alt+Shift+KeyQ", "Close the tab", "Tabs"],
    ["sleep", "Alt+KeyU", "Put the tab to sleep", "Tabs"],
    ["sleep-others", "Alt+Shift+KeyU", "Put the space's other tabs to sleep", "Tabs"],
    ["scratchpad", "Alt+Minus", "Show or hide the scratchpad", "Tabs"],
    ["to-scratchpad", "Alt+Shift+Minus", "Send the tab to the scratchpad", "Tabs"],
    ...Array.from({ length: 10 }, (_, i) => [`space-${i + 1}`, `Alt+Digit${(i + 1) % 10}`, `Go to space ${i + 1}`, "Spaces"]),
    ...Array.from({ length: 10 }, (_, i) => [`send-${i + 1}`, `Alt+Shift+Digit${(i + 1) % 10}`, `Send the tab to space ${i + 1}`, "Spaces"]),
    ["last-space", "Alt+Backquote", "The space you were on before", "Spaces"],
    ["hints", "Alt+Semicolon", "Link hints", "Zenith", true],
    ["hints-tab", "Alt+Shift+Semicolon", "Link hints, in a new tab", "Zenith", true],
    ["launcher", "Alt+KeyD", "The launcher: open a page, search, bookmarks (Ctrl+Tab: its other modes)", "Zenith"],
    ["dash", "Alt+KeyN", "The Dash: calendar, weather, media, timers, toggles", "Zenith"],
    ["overview", "Alt+KeyO", "The overview: every tab as a picture", "Zenith"],
    ["rice", "Alt+Shift+KeyP", "Looks: the rice picker (themes, colours, glass, bars, font)", "Zenith"],
    ["reload-rice", "Alt+Shift+KeyC", "Read zenith.conf again", "Zenith"],
    ["passthrough", "Alt+KeyP", "Passthrough: every key to the page, until Alt+P", "Zenith"],
    ["keys", "Alt+Shift+Slash", "These keys", "Zenith"],
    ["restart", "Alt+Shift+KeyR", "Restart Zen (your tabs come back)", "Zenith"],
    ["quit", "Alt+Shift+KeyE", "Quit Zen", "Zenith"],
  ],
  // (Held down, these repeat; the rest happen once a press.)
  REPEAT: new Set(["focus-left", "focus-down", "focus-up", "focus-right", "scroll-left", "scroll-down", "scroll-up", "scroll-right"]),

  init() {
    this.byName = new Map(this.LIST.map(e => [e[0], e]));
    this.read();
    const read = () => this.read();
    const prefs = [SHELL.ON, SHELL.BINDINGS, SHELL.SITES];
    for (const p of prefs) Services.prefs.addObserver(p, read);
    const key = e => this.key(e);
    window.addEventListener("keydown", key, true);
    onUnload(() => {
      for (const p of prefs) Services.prefs.removeObserver(p, read);
      window.removeEventListener("keydown", key, true);
    });
    window.ZenithShell = { keys: this, tiler: Tiler, spaces: ShellSpaces, scratchpad: Scratchpad, modes: ShellModes, mouse: ShellMouse, sheet: KeySheet, nag: Nagbar, tabs: ShellTabs }; // the settings page, the page actor, the Dash, tools/checks
  },

  read() {
    this.on = Services.prefs.getBoolPref(SHELL.ON, true);
    // "name=Alt+KeyX, name=" (cleared): only what differs from the defaults.
    const changed = new Map(Services.prefs.getStringPref(SHELL.BINDINGS, "").split(",").map(x => x.trim()).filter(x => x.includes("="))
      .map(x => [x.slice(0, x.indexOf("=")).trim(), x.slice(x.indexOf("=") + 1).trim()]));
    this.combos = new Map();
    this.map = new Map();
    for (const [name, combo] of this.LIST) {
      const c = changed.has(name) ? changed.get(name) : combo;
      this.combos.set(name, c);
      if (c) this.map.set(c, name);
    }
    this.sites = Services.prefs.getStringPref(SHELL.SITES, "").split(/[\s,]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
  },

  combo(e) {
    return [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Meta", e.code].filter(Boolean).join("+");
  },

  // "Alt+Shift+KeyH" → "Alt+Shift+H".
  pretty(combo) {
    if (!combo) return "";
    const NAMES = { Semicolon: ";", Backquote: "`", Minus: "-", Equal: "=", Slash: "/", Backslash: "\\", BracketLeft: "[",
                    BracketRight: "]", Quote: "'", Comma: ",", Period: ".", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓" };
    return combo.split("+").map(p => NAMES[p] ?? p.replace(/^Key|^Digit|^Numpad|^Char:/, "")).join("+");
  },

  // The page you're on keeps its Alt keys (Tiling and keys › Sites that keep their Alt keys).
  siteKeeps() {
    if (!this.sites.length) return false;
    let host = "";
    try {
      host = gBrowser.currentURI?.host?.toLowerCase() ?? "";
    } catch {}
    return !!host && this.sites.some(s => host === s || host.endsWith("." + s));
  },

  free() {
    return !ShellModes.passthrough && !this.siteKeeps();
  },

  key(e) {
    if (e.isComposing || this.recording) return; // (Zenith's page is taking a new key)
    if (ShellModes.mode) return ShellModes.key(e);
    if (!(e.altKey || e.ctrlKey || e.metaKey)) return;
    // (A key set in about:keyboard by its character, one no key position
    // stands for: "Alt+Char:Ö".)
    const name = this.map.get(this.combo(e)) ?? this.map.get(this.combo(e).replace(/[^+]+$/, `Char:${e.key.toUpperCase()}`));
    if (!name) return;
    if (name === "passthrough" ? !this.on : !this.free() || !(this.on || this.byName.get(name)[4])) return;
    // Alt+Enter in the address bar is Firefox's own: open in a new tab.
    if (name === "new-tab" && e.target?.closest?.("#urlbar")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat && !this.REPEAT.has(name)) return;
    try {
      this.run(name);
    } catch (err) {
      console.error(`[Zenith] Shell: ${name}`, err);
    }
  },

  run(name) {
    const space = name.match(/^(space|send)-(\d+)$/);
    if (space) return space[1] === "space" ? ShellSpaces.go(+space[2]) : ShellSpaces.send(+space[2]);
    const dir = name.match(/^(focus|move)-(left|down|up|right)$/);
    if (dir) return Tiler[dir[1]](dir[2]);
    const scroll = name.match(/^scroll-(left|down|up|right)$/);
    if (scroll) return PageScroll.by(scroll[1]);
    switch (name) {
      case "new-tab": return BrowserCommands.openTab();
      case "new-tile": return Tiler.newTile();
      case "close": return gBrowser.removeTab(gBrowser.selectedTab, { animate: true });
      case "split-right": return Tiler.next("right");
      case "split-below": return Tiler.next("bottom");
      case "flip": return Tiler.flip();
      case "resize": return ShellModes.resize();
      case "passthrough": return ShellModes.togglePassthrough();
      case "last-space": return ShellSpaces.last();
      case "scratchpad": return Scratchpad.toggle();
      case "to-scratchpad": return Scratchpad.send();
      case "sleep": return ShellTabs.sleep();
      case "sleep-others": return ShellTabs.sleepOthers();
      case "hints": return LinkHints.show(false).catch(e => console.error("[Zenith] link hints", e));
      case "hints-tab": return LinkHints.show(true).catch(e => console.error("[Zenith] link hints", e));
      case "keys": return KeySheet.toggle();
      case "launcher": return window.ZenithSwitcher?.show?.("", "open");
      case "dash": return DashLoader.toggle();
      case "layout": return Layouts.cycle();
      case "layout-back": return Layouts.cycle(-1);
      case "layout-action": return Layouts.action();
      case "consume-left": return Layouts.consumeOrExpel("left");
      case "consume-right": return Layouts.consumeOrExpel("right");
      case "consume": return Layouts.consume();
      case "expel": return Layouts.expel();
      case "centre": return Layouts.centre();
      case "overview": return window.ZenithOverview?.toggle();
      case "rice": return RicePicker.toggle();
      case "reload-rice": return window.ZenithRice?.reload(true);
      case "restart": return Nagbar.ask("restart");
      case "quit": return Nagbar.ask("quit");
    }
  },
};

/* Binding modes, as i3's: resize (a key at a time changes a tile's size,
   until Esc) and passthrough (no Shell keys at all). A pill at the top of
   the page says which one is on, as i3bar does. */
const ShellModes = {
  mode: null,
  passthrough: false,

  pill() {
    const text = this.mode === "resize" ? "resize · hjkl or arrows, = to even out, Esc to end"
               : this.passthrough ? `passthrough · ${ShellKeys.pretty(ShellKeys.combos.get("passthrough")) || "Alt+P"} to end` : "";
    // (With the bar on, the mode shows in it, as i3bar's does.)
    if (BarLoader.bar?.mode(text)) return void this.node?.removeAttribute("show");
    this.node ??= (document.getElementById("zen-main-app-wrapper") ?? document.body).appendChild(el("div", { id: "zenith-mode" }));
    this.node.textContent = text;
    this.node.toggleAttribute("show", !!text);
  },

  togglePassthrough() {
    this.passthrough = !this.passthrough;
    this.pill();
  },

  resize() {
    if (this.mode === "resize") return this.end();
    const here = () => !!Tiler.data() || Layouts.inStrip(gBrowser.selectedTab);
    if (!here()) return hint("Resize mode is for a split (Alt+Shift+Enter makes one) or the scroller");
    this.mode = "resize";
    this.left = () => !here() && this.end();
    gBrowser.tabContainer.addEventListener("TabSelect", this.left);
    this.pill();
  },

  end() {
    if (this.left) gBrowser.tabContainer.removeEventListener("TabSelect", this.left);
    this.mode = this.left = null;
    this.pill();
  },

  // In a mode every key is the mode's (i3 swallows the rest).
  key(e) {
    if (["Alt", "Shift", "Control", "Meta"].includes(e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === "Escape" || e.key === "Enter" || ShellKeys.map.get(ShellKeys.combo(e)) === "resize") return this.end();
    const dir = { KeyH: "left", ArrowLeft: "left", KeyL: "right", ArrowRight: "right", KeyK: "up", ArrowUp: "up", KeyJ: "down", ArrowDown: "down" }[e.code];
    if (dir) Layouts.resize(dir) || Tiler.resize(dir);
    else if (e.code === "Equal" || e.code === "Digit0") Layouts.even() || Tiler.even();
  },
};

/* The tiles: Zen's split view is already a tree (a node has a direction,
   row or column, and children with their share of it), so the Shell works
   on that tree and has Zen draw it. Zen keeps the tree with the session. */
const Tiler = {
  get S() {
    return window.gZenViewSplitter;
  },

  init() {
    // Tiles in one split (Tiling and keys › Tiles in one split): Zen's own is 4; 0 is
    // no limit (experimental: Zen's grid takes any number).
    // A strip (the scroller with every tab of the space) has none: Zen's
    // own checks read MAX_TABS, so it answers for the space you're on.
    let max = 4;
    const cap = () => {
      const n = parseInt(Services.prefs.getStringPref(SHELL.TILES, ""), 10);
      max = n === 0 ? Infinity : n >= 2 && n <= 12 ? n : 4;
    };
    // An essential in a split: Zen copies it (its split can't hold one).
    // Unless Tiling and keys › Tiles › Splitting an essential says Zen's
    // way, nothing is split and a notice says why (any way in: Zen's menu,
    // a drag, a key, a link opened beside it).
    const split = this.S?.splitTabs;
    if (split) {
      this.S.splitTabs = function (tabs, ...rest) {
        if (Array.isArray(tabs) && tabs.some(t => t?.hasAttribute?.("zen-essential")) &&
            (Services.prefs.getStringPref("zenith.shell.split-essential", "") || "warn") === "warn") {
          hint("Zen can't split an essential without copying it, so it stays as it is (Settings › Tiling and keys › Splitting an essential)");
          return undefined;
        }
        // Glance's split button: its page beside the tab it was opened from.
        const g = Tiler.glanceSplit;
        if (g && Array.isArray(tabs) && tabs.length === 2 && tabs.includes(g)) {
          Tiler.glanceSplit = null;
          const anchor = tabs.find(t => t !== g);
          if (Tiler.data(anchor) || Layouts.strip()) return Tiler.insert(g, anchor);
          // (A tab on its own: the page on the side every new tile goes.)
          const side = Tiler.sideFor(anchor), first = side === "left" || side === "top";
          return split.call(this, first ? [g, anchor] : [anchor, g], side === "left" || side === "right" ? "vsep" : "hsep", first ? 0 : 1);
        }
        return split.call(this, tabs, ...rest);
      };
      onUnload(() => (this.S.splitTabs = split));
    }
    // Zen's "Open link in split view" and Glance's split button put the new
    // page where Zen picks (the end of a split, the last column, a side of
    // its own): it goes beside the tile you're on instead, where the Shell
    // puts any new tile (Tiling and keys › New tiles; in a strip, the
    // column after it), split or not.
    const link = this.S?.splitLinkInNewTab;
    if (link) {
      this.S.splitLinkInNewTab = function () {
        const current = window.gZenGlanceManager?.getTabOrGlanceParent(gBrowser.selectedTab) ?? gBrowser.selectedTab;
        if (!window.gContextMenu) return link.call(this);
        // (Zen's own, from here: the link's address, opened with its page's principal.)
        const m = window.gContextMenu;
        const url = m.linkURL || m.mediaURL || m.contentData.docLocation || m.target.ownerDocument.location.href;
        const tab = this.openAndSwitchToTab(url, { skipRoute: true, inBackground: false, triggeringPrincipal: m.principal });
        if (tab) Tiler.insert(tab, current);
      };
      onUnload(() => (this.S.splitLinkInNewTab = link));
    }
    const G = window.gZenGlanceManager, glance = G?.splitGlance;
    if (glance) {
      G.splitGlance = async function (...args) {
        Tiler.glanceSplit = gBrowser.selectedTab;
        try {
          return await glance.apply(this, args);
        } finally {
          Tiler.glanceSplit = null;
        }
      };
      onUnload(() => (G.splitGlance = glance));
    }
    if (this.S) {
      Object.defineProperty(this.S, "MAX_TABS", { configurable: true, get: () => max, set: v => (max = v) });
      onUnload(() => {
        delete this.S.MAX_TABS;
        this.S.MAX_TABS = 4;
      });
    }
    Services.prefs.addObserver(SHELL.TILES, cap);
    onUnload(() => Services.prefs.removeObserver(SHELL.TILES, cap));
    cap();
  },

  data(tab = gBrowser.selectedTab) {
    return NewTabBelow.splitOf(tab);
  },

  // The tree's leaf for a tab (Zen's own map only has drawn ones).
  leaf(data, tab) {
    const walk = n => (n.tab ? (n.tab === tab ? n : null) : n.children.reduce((f, c) => f ?? walk(c), null));
    return data?.layoutTree ? walk(data.layoutTree) : null;
  },

  box(tab) {
    return tab?.linkedBrowser?.closest(".browserSidebarContainer")?.getBoundingClientRect() ?? null;
  },

  // The tile beside a tab's, that way: the nearest, then the one sharing
  // most of that edge.
  neighbour(tab, dir) {
    const data = this.data(tab), a = data && this.box(tab);
    if (!a) return null;
    let best = null, score = Infinity;
    for (const t of data.tabs) {
      const b = t !== tab && this.box(t);
      if (!b) continue;
      const gap = { left: a.left - b.right, right: b.left - a.right, up: a.top - b.bottom, down: b.top - a.bottom }[dir];
      const shared = dir === "left" || dir === "right" ? Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
                                                       : Math.min(a.right, b.right) - Math.max(a.left, b.left);
      if (gap < -8 || shared <= 8) continue;
      const s = Math.max(gap, 0) * 10 - shared;
      if (s < score) [score, best] = [s, t];
    }
    return best;
  },

  focus(dir) {
    if (Layouts.focus(dir)) return;
    const tab = gBrowser.selectedTab, to = this.neighbour(tab, dir);
    if (to) return void (gBrowser.selectedTab = to);
    this.step(dir === "left" || dir === "up" ? -1 : 1);
  },

  // Past the last tile: the tab before or after (the split's other tiles
  // skipped), as niri walks its columns.
  step(by) {
    const tab = gBrowser.selectedTab, own = this.data(tab)?.tabs ?? [tab];
    const tabs = gBrowser.visibleTabs.filter(t => !t.closing && !t.hasAttribute("zen-empty-tab") && !t.hasAttribute("zen-glance-tab"));
    const at = own.map(t => tabs.indexOf(t)).filter(i => i >= 0);
    if (!at.length) return;
    for (let i = (by < 0 ? Math.min(...at) : Math.max(...at)) + by; i >= 0 && i < tabs.length; i += by) {
      if (!own.includes(tabs[i])) return void (gBrowser.selectedTab = tabs[i]);
    }
  },

  move(dir) {
    if (Layouts.move(dir)) return;
    const tab = gBrowser.selectedTab, to = this.neighbour(tab, dir);
    if (to) {
      SplitReorder.swap(tab, to);
      gBrowser.selectedTab = tab;
      return;
    }
    // Past the split's edge: out of it, as i3 moves a window out of its container.
    if (this.data(tab)) {
      this.S.removeTabFromGroup(tab);
      gBrowser.selectedTab = tab;
      return;
    }
    if (dir === "left" || dir === "up") gBrowser.moveTabBackward();
    else gBrowser.moveTabForward();
  },

  // Where a new tile goes: as Alt+B or Alt+V said, or by Shell › New
  // tiles (along the tile's longer side, Hyprland's dwindle, by default).
  sideFor(anchor) {
    const next = this.nextSide;
    this.nextSide = null;
    if (next) return next;
    const how = Services.prefs.getStringPref(SHELL.NEW_TILE, "") || "dwindle";
    if (how === "right") return "right";
    if (how === "below") return "bottom";
    const b = (this.data(anchor) && this.box(anchor)) || gBrowser.tabpanels.getBoundingClientRect();
    return b.width >= b.height ? "right" : "bottom";
  },

  next(side) {
    this.nextSide = side;
    hint(side === "right" ? "The next tile goes to the right" : "The next tile goes below");
  },

  full() {
    hint(`This split is full (${this.S?.MAX_TABS ?? 4} tiles: Tiling and keys › Tiles in one split)`);
  },

  // Alt+Shift+Enter: the address bar, and the tab it opens is a tile.
  newTile() {
    const anchor = gBrowser.selectedTab, data = this.data(anchor);
    if (data && data.tabs.length >= this.S.MAX_TABS) return this.full();
    const side = this.sideFor(anchor);
    NewTabBelow.watch(made => this.insert(made, anchor, side));
    BrowserCommands.openTab();
  },

  // A tab becomes a tile beside `anchor`'s, on `side`.
  insert(tab, anchor, side = this.sideFor(anchor)) {
    const S = this.S;
    try {
      if (!S || !tab?.isConnected || !anchor?.isConnected || tab === anchor) return;
      if (Layouts.insert(tab, anchor)) return;
      if (this.data(tab)) S.removeTabFromGroup(tab);
      let data = this.data(anchor);
      if (data && data.tabs.length >= S.MAX_TABS) return this.full();
      if (!data) {
        const tabs = side === "left" || side === "top" ? [tab, anchor] : [anchor, tab];
        S.splitTabs(tabs, side === "left" || side === "right" ? "vsep" : "hsep", tabs.indexOf(tab));
        return;
      }
      // Zen adds it at the end of the split; the Shell moves it beside the anchor.
      S.splitTabs([anchor, tab], undefined, -1, { activate: false });
      data = this.data(anchor);
      const leaf = this.leaf(data, tab);
      if (leaf && this.leaf(data, anchor)) {
        S.removeNode(leaf);
        S.splitIntoNode(this.leaf(data, anchor), leaf, side, 0.5);
      }
      gBrowser.selectedTab = tab;
      S.activateSplitView(data, true);
      this.save();
    } catch (e) {
      console.error("[Zenith] Shell: a new tile", e);
    }
  },

  // Alt+Shift+click on a link (its page sends it here): a new tile beside
  // the one it was clicked in.
  link(url, principal, browser) {
    const anchor = (browser && gBrowser.getTabForBrowser(browser)) || gBrowser.selectedTab, data = this.data(anchor);
    if (data && data.tabs.length >= this.S.MAX_TABS) return this.full();
    const tab = gBrowser.addTab(url, {
      triggeringPrincipal: principal ?? Services.scriptSecurityManager.createNullPrincipal({ userContextId: anchor.userContextId }),
      userContextId: anchor.userContextId,
      inBackground: true,
    });
    this.insert(tab, anchor);
  },

  // A tile goes to `side` of another's (Alt+drag onto its edge).
  place(tab, target, side) {
    const S = this.S, data = this.data(tab);
    if (!data || data !== this.data(target) || tab === target) return;
    const leaf = this.leaf(data, tab);
    S.removeNode(leaf);
    S.splitIntoNode(this.leaf(data, target), leaf, side, 0.5);
    this.tidy(data.layoutTree);
    gBrowser.selectedTab = tab;
    S.activateSplitView(data, true);
    this.save();
  },

  flip() {
    const data = this.data(), parent = this.leaf(data, gBrowser.selectedTab)?.parent;
    if (!parent) return hint("Alt+E flips a split's direction");
    parent.direction = parent.direction === "row" ? "column" : "row";
    this.tidy(data.layoutTree);
    this.S.activateSplitView(data, true);
    this.save();
  },

  // Zen's tree never has a node inside one of the same direction: folded in.
  tidy(node) {
    if (!node?.children) return;
    for (let i = 0; i < node.children.length; i++) {
      const c = node.children[i];
      if (c.children && c.direction === node.direction) {
        for (const g of c.children) {
          g.sizeInParent *= c.sizeInParent / 100;
          g.parent = node;
        }
        node.children.splice(i, 1, ...c.children);
        this.S._removeNodeSplitters?.(c, false);
        i--;
        continue;
      }
      this.tidy(c);
    }
  },

  // The two nodes either side of the edge a tile's resize moves, along
  // `axis`: the edge after the tile (`after`) or before it, and how many
  // pixels the whole of their parent is.
  edge(leaf, axis, after) {
    let x = leaf;
    while (x?.parent && x.parent.direction !== axis) x = x.parent;
    const p = x?.parent;
    if (!p) return null;
    const i = p.children.indexOf(x);
    const j = after ? (i + 1 < p.children.length ? i + 1 : i - 1) : (i > 0 ? i - 1 : i + 1);
    const [a, b] = j > i ? [x, p.children[j]] : [p.children[j], x];
    const panels = gBrowser.tabpanels.getBoundingClientRect(), at = p.positionToRoot ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const px = axis === "row" ? (panels.width * (100 - at.left - at.right)) / 100 : (panels.height * (100 - at.top - at.bottom)) / 100;
    return { a, b, from: [a.sizeInParent, b.sizeInParent], px };
  },

  // Moves an edge by `d` (in % of its parent), no tile under 10%.
  shift(edge, d) {
    const [fa, fb] = edge.from;
    d = Math.max(10 - fa, Math.min(d, fb - 10));
    edge.a.sizeInParent = fa + d;
    edge.b.sizeInParent = fb - d;
  },

  // Resize mode: l and j grow the tile (to the right, downwards), h and k
  // shrink it, a twentieth at a time.
  resize(dir) {
    const data = this.data(), leaf = this.leaf(data, gBrowser.selectedTab);
    const edge = leaf && this.edge(leaf, dir === "left" || dir === "right" ? "row" : "column", true);
    if (!edge) return;
    const grow = dir === "right" || dir === "down" ? 5 : -5;
    this.shift(edge, edge.a.tab === gBrowser.selectedTab || this.holds(edge.a, gBrowser.selectedTab) ? grow : -grow);
    this.S.applyGridLayout(data.layoutTree);
    this.save();
  },

  holds(node, tab) {
    return node.tab ? node.tab === tab : node.children.some(c => this.holds(c, tab));
  },

  even(node = this.data()?.layoutTree, top = true) {
    if (!node?.children) return;
    for (const c of node.children) {
      c.sizeInParent = 100 / node.children.length;
      this.even(c, false);
    }
    if (top) {
      this.S.applyGridLayout(node);
      this.save();
    }
  },

  // A split's new shape saved with the session: SessionStore saves a
  // moment after a split is shown, and is told the same way, with no page
  // to restore. (Zen's own saveState is gone.)
  save() {
    try {
      gBrowser.tabContainer.dispatchEvent(new CustomEvent("TabSplitViewActivate", { detail: { tabs: [] } }));
    } catch {}
  },
};

/* The mouse, as i3's floating_modifier and Hyprland's bindm: Alt+drag a
   tile, Alt+right-drag resizes it, Alt+wheel walks the spaces. The window
   sees an Alt+press over a page first (r79); the page, told by Zenith,
   starts no selection or drag from it, and still gets its click (so
   Alt+click is still Zen's Glance). */
/* --- Scrolling the page by keys (Ctrl+Alt+H/J/K/L) ---------------------------------
   The page's helper (link hints') scrolls what's under the middle of the
   page (a scrolling box there, else the page), smoothly; held, it keeps on. */
const PageScroll = {
  async by(dir) {
    const actor = await PageActors.in(gBrowser.selectedBrowser, "ZenithHints", "link-hints.sys.mjs");
    const step = 80, now = Date.now(), held = now - (this.last ?? 0) < 120;
    this.last = now;
    const [x, y] = { left: [-step, 0], right: [step, 0], up: [0, -step], down: [0, step] }[dir];
    actor?.sendAsyncMessage("scroll", { x, y, smooth: !held });
  },
};

/* --- Glance's and Peek's buttons -------------------------------------------------
   Where they sit (Panels › Glance's and Peek's buttons): to the right or
   the left of the page, above or below it in a row. */
const GlanceButtons = {
  PREF: "zenith.plus.glance-buttons", // right · left · top · bottom

  init() {
    const where = () => root.setAttribute("zenith-glance-buttons", ["left", "top", "bottom"].find(v => v === Services.prefs.getStringPref(this.PREF, "")) ?? "right");
    where();
    Services.prefs.addObserver(this.PREF, where);
    onUnload(() => Services.prefs.removeObserver(this.PREF, where));
  },
};

/* --- A tile closed comes back into its split (Ctrl+Shift+T) ----------------------
   Every tile carries an id in its session data; a tile that closes also
   keeps its neighbour's, and when it comes back it joins that neighbour's
   split again, beside it (if the split still has room). */
const TileRestore = {
  ID: "zenith-tile",
  NEXT: "zenith-tile-next",

  init() {
    const closing = e => {
      const tab = e.target, data = Tiler.data(tab);
      if (!data) return;
      const order = Layouts.order(data), i = order.indexOf(tab), next = order[i - 1] ?? order[i + 1];
      if (next) SessionStore.setCustomTabValue(tab, this.NEXT, this.id(next));
    };
    const restored = e => {
      const tab = e.target, want = SessionStore.getCustomTabValue(tab, this.NEXT);
      if (!want) return;
      SessionStore.deleteCustomTabValue(tab, this.NEXT);
      const anchor = gBrowser.tabs.find(t => t !== tab && SessionStore.getCustomTabValue(t, this.ID) === want);
      // (A split of two is gone once one closed: made again.)
      if (anchor && !anchor.pinned && gBrowser.visibleTabs.includes(anchor)) setTimeout(() => NewTabBelow.join(tab, anchor), 0);
    };
    // (Before SessionStore takes the closed tab's data.)
    window.addEventListener("TabClose", closing, true);
    gBrowser.tabContainer.addEventListener("SSTabRestoring", restored);
    onUnload(() => {
      window.removeEventListener("TabClose", closing, true);
      gBrowser.tabContainer.removeEventListener("SSTabRestoring", restored);
    });
  },

  id(tab) {
    let v = SessionStore.getCustomTabValue(tab, this.ID);
    if (!v) SessionStore.setCustomTabValue(tab, this.ID, (v = Math.random().toString(36).slice(2, 10)));
    return v;
  },
};

/* --- Layouts: each space's own (Tiling and keys › Layout; Alt+Y the next, Alt+Shift+Y the one before) ---
   A layout only changes how a space's tabs are shown: the tabs stay plain
   tabs, so the sidebar, folders, sleeping, the session and Ctrl+Tab see
   them as they are.
   Dwindle: a split's new tile splits the one you're on along its longer
   side (Hyprland's). Master: one master tile and a stack (dwm's; or
   centred, the stack either side); Alt+M makes the tile you're on the
   master. Monocle: the tile you're on fills the view, Alt+H and Alt+L go
   to the others.
   Scroller (niri's): every tab of the space (not essentials, pinned tabs,
   folders or Firefox's groups) is a column on a strip, in the sidebar's
   order. The strip is drawn over the page area, nothing more: the columns
   in view are shown side by side (Zen's zenModeActive keeps a page that
   isn't the selected tab's painted), the rest wait to the side as
   background tabs. A new tab is a column right of yours. A column can hold
   tiles stacked (Alt+[ and Alt+], Alt+, and Alt+., or Alt+drag onto a
   column's top or bottom); its width is a new column's (Tiling and keys),
   Alt+M the next of a third, a half, two thirds, Alt+F the whole view,
   Alt+R then h and l a tenth at a time, or the gap between two columns
   dragged. A tab's place (its column, width, height) is kept with the
   session.
   The layout you chose last is every unset space's, in every window
   (private ones too) and after a restart; dwindle until you choose. */
const Layouts = {
  ALL: ["dwindle", "master", "scroller", "monocle"],
  NAMES: { dwindle: "Dwindle", master: "Master and stack", scroller: "Scroller", monocle: "Monocle" },
  PREF: "zenith.shell.layout", // a space you haven't set: "" or "last" (the layout you chose last), or one of ALL
  LAST: "zenith.internal.layout.last", // the layout you chose last
  SPACES: "zenith.internal.layout.spaces", // { space: layout }
  WIDTHS: [1 / 3, 1 / 2, 2 / 3], // niri's preset column widths (Alt+M)
  FOCUS: "zenith.shell.scroller-focus", // view · centre · overflow (niri's center-focused-column never · always · on-overflow)
  LONE: "zenith.shell.scroller-centre-lone", // niri's always-center-single-column
  NEW_WIDTH: "zenith.shell.scroller-width", // third · half · twothirds · full
  FILL: "zenith.shell.scroller-fill", // too few columns widen to fill the view
  KEPT: "zenith.internal.layout.kept", // { space: [shape…] }: its splits while the space is a scroller
  KEY: "zenith-col", // a tab's place on the strip, kept with the session: { c: column, w: width, h: height, f: width before Alt+F }
  places: new WeakMap(),
  seen: new WeakMap(), // a tile → when you were last on it (a column comes back to that tile)
  clock: 0,
  // The tabs you opened, each with the one you opened it from and the view
  // then: closing it goes back there (Firefox's owner, niri's
  // activate_prev_column_on_removal), one after another.
  chain: [],
  restoring: new WeakSet(), // tabs coming back (Ctrl+Shift+T): left where SessionStore puts them
  burst: null, // the last tab opened while you stayed on a column: { from, tab }
  slept: new WeakSet(), // columns you put to sleep in view: a card until you go to them
  cards: new Map(), // a sleeping column in view → its card
  views: new Map(), // space → where the view's left edge is on its strip (px)

  init() {
    window.ZenithLayouts = this; // the bar's module, the settings page, tools/checks
    const P = Services.prefs, W = window.gZenWorkspaces;
    // A strip saved by 0.18.5 or 0.18.6 (one split of many tabs) can't be
    // restored by Zen: what Firefox and Zen write is cleaned, and lost tabs
    // offered back (rescue).
    sessionSaneOnce();
    (window.SessionStore?.promiseAllWindowsRestored ?? Promise.resolve()).then(() => setTimeout(() => this.rescue().catch(e => console.error("[Zenith] a strip's lost tabs", e)), 2500));
    this.migrate();
    // A column's page shown though it isn't the selected tab's: Firefox's
    // deck hides every other panel with a rule only a browser-level (agent)
    // sheet can undo.
    const SHEET = "data:text/css," + encodeURIComponent("#tabbrowser-tabpanels[zenith-strip] > .browserSidebarContainer[zenith-col] " +
      "{ -moz-subtree-hidden-only-visually: 0 !important; visibility: inherit !important; }");
    try {
      window.windowUtils.loadSheetUsingURIString(SHEET, window.windowUtils.AGENT_SHEET);
      onUnload(() => window.windowUtils.removeSheetUsingURIString(SHEET, window.windowUtils.AGENT_SHEET));
    } catch (e) {
      console.error("[Zenith] scroller: the columns' sheet", e);
    }
    this.here = W?.activeWorkspace;
    this.laid = this.of(); // (the layout this window is laid out in: the prefs' observer compares)
    const spaceChanged = () => {
      const was = this.here && this.of(this.here);
      this.here = W?.activeWorkspace;
      this.laid = this.of();
      if (was === "monocle" && this.of() !== "monocle") SplitSolo.off();
      if (this.of() === "monocle") setTimeout(() => this.solo(), 0);
      if (this.of() === "scroller") this.absorb();
      this.paintSoon();
      this.tell();
    };
    W?.addChangeListeners?.(spaceChanged);
    const select = () => {
      const tab = gBrowser.selectedTab;
      this.seen.set(tab, ++this.clock);
      this.slept.delete(tab);
      if (!this.selecting) {
        // (Going to a tab you opened keeps the way back from it; going
        // anywhere else forgets the rest, as Firefox does with its owner.)
        this.chain.length = this.chain.findLastIndex(c => c.tab === tab) + 1;
        if (this.burst?.from !== tab) this.burst = null;
      }
      if (this.of() === "monocle") this.solo();
      this.paintSoon();
      this.guardSoon();
    };
    // niri: a new tab is a column right of the one you're on; tabs opened one
    // after another while you stay put (links opened in the background) keep
    // the order you opened them in.
    const opened = e => {
      const tab = e.target, from = gBrowser.selectedTab;
      if (this.of() === "scroller" && from !== tab && this.members().includes(from) && this.member(tab)) {
        const b = this.burst, after = b?.from === from && b.tab.isConnected && !b.tab.closing && this.member(b.tab) ? b.tab : this.last(from);
        // (Once Firefox is done opening it: a tab coming back, Ctrl+Shift+T,
        // stays where it was.)
        Promise.resolve().then(() => {
          if (this.restoring.has(tab) || !tab.isConnected || !after || after === tab || !this.member(tab)) return this.paintSoon();
          try {
            gBrowser.moveTabAfter(tab, after);
          } catch (err) {
            console.error("[Zenith] scroller: a new column", err);
          }
          this.paintSoon();
        });
        this.burst = { from, tab };
        this.chain.push({ tab, from, view: this.views.get(this.space()) });
      }
      this.paintSoon();
    };
    // Closing the tab you're on: the next is niri's (Layouts.successor).
    const closed = e => {
      const tab = e.target;
      if (tab !== gBrowser.selectedTab || this.of() !== "scroller" || !this.members().includes(tab)) {
        this.chain = this.chain.filter(c => c.tab !== tab);
        return this.paintSoon();
      }
      const next = this.successor(tab), back = this.chain.findLast(c => c.tab === tab);
      this.chain = this.chain.filter(c => c.tab !== tab);
      if (back?.view != null && next === back.from) this.views.set(this.space(), back.view);
      if (next) {
        this.selecting = true;
        try {
          gBrowser.selectedTab = next;
        } finally {
          this.selecting = false;
        }
      }
      this.paintSoon();
    };
    const repaint = () => this.paintSoon();
    const C = gBrowser.tabContainer;
    C.addEventListener("TabSelect", select);
    C.addEventListener("TabOpen", opened);
    const restoring = e => this.restoring.add(e.target);
    C.addEventListener("SSTabRestoring", restoring);
    window.addEventListener("TabClose", closed, true); // (before Firefox picks a tab)
    const EVENTS = ["TabMove", "TabPinned", "TabUnpinned", "TabGrouped", "TabUngrouped", "TabHide", "TabShow", "TabBrowserDiscarded",
                    "TabBrowserInserted", "SSTabRestored", "TabAttrModified"];
    for (const ev of EVENTS) C.addEventListener(ev, repaint);
    for (const ev of ["MozDOMFullscreen:Entered", "MozDOMFullscreen:Exited", "fullscreen"]) window.addEventListener(ev, repaint);
    // Firefox picks the tab to show after closing or unloading one: in the
    // scroller, niri's (never one of the tabs going: `exclude`).
    const blurTo = gBrowser._findTabToBlurTo;
    if (blurTo) {
      gBrowser._findTabToBlurTo = function (tab, exclude) {
        try {
          const next = Layouts.of() === "scroller" && Layouts.members().includes(tab) ? Layouts.successor(tab, [tab, ...(exclude ?? [])]) : null;
          if (next) return next;
        } catch {}
        return blurTo.apply(this, arguments);
      };
      onUnload(() => (gBrowser._findTabToBlurTo = blurTo));
    }
    // A split made in a scroller space (Zen's Split, a link opened in a
    // split, a tab dropped on a page): columns side by side instead.
    const S = window.gZenViewSplitter, split = S?.splitTabs;
    if (split) {
      S.splitTabs = function (tabs, ...rest) {
        if (Layouts.of() === "scroller" && !Tiler.glanceSplit && Array.isArray(tabs) && tabs.length > 1 && tabs.every(t => Layouts.member(t))) {
          try {
            return void Layouts.side(tabs);
          } catch (e) {
            console.error("[Zenith] scroller: a split as columns", e);
          }
        }
        return split.call(this, tabs, ...rest);
      };
      onUnload(() => (S.splitTabs = split));
    }
    // A click in a column's page: that column is the one you're on.
    const press = e => {
      const box = inWindow(e)?.closest?.(".browserSidebarContainer[zenith-col]");
      const tab = box && gBrowser.getTabForBrowser(box.querySelector("browser"));
      if (tab && tab !== gBrowser.selectedTab) gBrowser.selectedTab = tab;
    };
    gBrowser.tabpanels.addEventListener("mousedown", press, true);
    // The page area resized (the sidebar opened, the window): laid out again.
    const resized = new ResizeObserver(repaint);
    resized.observe(gBrowser.tabpanels);
    const prefs = () => {
      if (!this.switching) {
        const now = this.of();
        try {
          if (this.laid && this.laid !== now) {
            this.leave(this.laid);
            this.enter(now);
          } else if (now === "master") this.enter("master");
        } catch (e) {
          console.error("[Zenith] layout", e);
        }
        this.laid = now;
      }
      this.paintSoon();
      this.tell();
    };
    const PREFS = [this.PREF, this.LAST, this.SPACES, this.FOCUS, this.LONE, this.NEW_WIDTH, this.FILL, "zenith.shell.master", "zenith.shell.master-ratio"];
    for (const p of PREFS) P.addObserver(p, prefs);
    onUnload(() => {
      W?.removeChangeListeners?.(spaceChanged);
      C.removeEventListener("TabSelect", select);
      C.removeEventListener("TabOpen", opened);
      C.removeEventListener("SSTabRestoring", restoring);
      window.removeEventListener("TabClose", closed, true);
      for (const ev of EVENTS) C.removeEventListener(ev, repaint);
      for (const ev of ["MozDOMFullscreen:Entered", "MozDOMFullscreen:Exited", "fullscreen"]) window.removeEventListener(ev, repaint);
      gBrowser.tabpanels.removeEventListener("mousedown", press, true);
      resized.disconnect();
      for (const p of PREFS) P.removeObserver(p, prefs);
      this.clear();
      this.layer?.remove();
    });
    // After the session is back: old strips back to tabs, a scroller space's
    // splits taken in, a monocle space's tile alone.
    (window.SessionStore?.promiseAllWindowsRestored ?? Promise.resolve()).then(() => setTimeout(() => {
      try {
        this.tidy();
        if (this.of() === "scroller") this.absorb();
        if (this.of() === "monocle") this.solo();
      } catch (e) {
        console.error("[Zenith] layouts after the session", e);
      }
      this.paintSoon();
      this.guardSoon();
    }, 500));
    this.paintSoon();
    this.tell(); // (the bar's layout module, if it came first)
  },

  // 0.18.6 and before: the settings' layout was every space's default and
  // came first as scroller for some; now an unset space has the layout you
  // chose last (dwindle until you choose).
  migrate() {
    const P = Services.prefs;
    if (P.getBoolPref("zenith.internal.layout.migrated-187", false)) return;
    P.setBoolPref("zenith.internal.layout.migrated-187", true);
    if (P.getStringPref(this.PREF, "") === "scroller") P.clearUserPref(this.PREF);
    P.clearUserPref("zenith.shell.scroller-tabs"); // (the strip is every tab of the space now)
  },

  space() {
    return window.gZenWorkspaces?.activeWorkspace ?? "";
  },

  // A strip saved before 0.18.6 (as one split of many tabs) loses its tabs
  // when Zen starts. The last session's file still has them: offered back,
  // once, with their history.
  async rescue() {
    if (Services.wm.getMostRecentWindow("navigator:browser") !== window) return;
    const P = Services.prefs, dir = PathUtils.profileDir, started = Services.startup.getStartupInfo?.().process?.getTime?.() ?? Date.now();
    let last = null;
    for (const parts of [["sessionstore-backups", "previous.jsonlz4"], ["sessionstore-backups", "recovery.jsonlz4"], ["sessionstore-backups", "recovery.baklz4"], ["sessionstore.jsonlz4"]]) {
      try {
        const path = PathUtils.join(dir, ...parts), state = await IOUtils.readJSON(path, { decompress: true });
        const at = state?.session?.lastUpdate || (await IOUtils.stat(path)).lastModified || 0;
        if (at && at < started && (!last || at > last.at)) last = { state, at };
      } catch {}
    }
    if (!last || P.getStringPref("zenith.internal.strip-rescued", "") === String(last.at)) return;
    const open = new Set();
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      for (const t of win.gBrowser.tabs) open.add(t.linkedBrowser?.currentURI?.spec);
    }
    const lost = [];
    for (const w of last.state.windows ?? []) {
      // (A strip is a split of many tabs, or a split group of many.)
      const count = new Map(), splitGroups = new Set((w.groups ?? []).filter(g => g.splitView).map(g => g.id));
      for (const t of w.tabs ?? []) {
        if (t.splitViewId) count.set(t.splitViewId, (count.get(t.splitViewId) ?? 0) + 1);
        if (splitGroups.has(t.groupId)) count.set(`g:${t.groupId}`, (count.get(`g:${t.groupId}`) ?? 0) + 1);
      }
      for (const t of w.tabs ?? []) {
        const entry = t.entries?.[(t.index || t.entries.length) - 1];
        const big = (count.get(t.splitViewId) ?? 0) > 4 || (count.get(`g:${t.groupId}`) ?? 0) > 4;
        if (big && entry?.url && !open.has(entry.url)) lost.push(t);
      }
    }
    if (!lost.length) return;
    const done = () => P.setStringPref("zenith.internal.strip-rescued", String(last.at));
    notice({
      title: `${lost.length} tab${lost.length === 1 ? "" : "s"} from your scroller didn't come back`,
      body: "They were in a scroller strip when Zen last closed, and Zen couldn't restore a strip saved by Zenith 0.18.5 or earlier. Reopen them here, with their history.",
      actions: [
        { label: `Reopen ${lost.length} tab${lost.length === 1 ? "" : "s"}`, run: () => {
          done();
          for (const data of lost) {
            const copy = { ...data };
            delete copy.splitViewId;
            delete copy.groupId;
            const tab = gBrowser.addTrustedTab("about:blank", { inBackground: true, skipAnimation: true });
            try {
              SessionStore.setTabState(tab, JSON.stringify(copy));
            } catch (e) {
              console.error("[Zenith] a strip's tab back", e);
            }
          }
        } },
        { label: "Not now", run: done },
      ],
    });
    this.rescueOffered = lost.length; // (tools/checks)
  },

  spaces() {
    try {
      return JSON.parse(Services.prefs.getStringPref(this.SPACES, "") || "{}");
    } catch {
      return {};
    }
  },

  of(space = this.space()) {
    const P = Services.prefs, own = space ? this.spaces()[space] : null;
    if (this.ALL.includes(own)) return own;
    const def = P.getStringPref(this.PREF, "");
    if (this.ALL.includes(def)) return def;
    const last = P.getStringPref(this.LAST, "");
    return this.ALL.includes(last) ? last : "dwindle";
  },

  set(how, space = this.space()) {
    if (!this.ALL.includes(how)) return;
    const was = this.of(space), all = this.spaces();
    if (space) all[space] = how;
    // (The prefs' observers lay a space out too: not while this does, or
    // Master's shape is taken for the one to come back to.)
    this.switching = true;
    try {
      Services.prefs.setStringPref(this.SPACES, JSON.stringify(all));
      Services.prefs.setStringPref(this.LAST, how);
      if (was !== how) {
        this.leave(was);
        this.enter(how);
      }
    } catch (e) {
      console.error("[Zenith] layout", e);
    } finally {
      this.switching = false;
      this.laid = this.of();
    }
    this.paintSoon();
    this.guardSoon();
    hint(`Layout: ${this.NAMES[how]}`);
    this.tell();
  },

  // Alt+Y the next layout, Alt+Shift+Y the one before.
  cycle(by = 1) {
    const n = this.ALL.length;
    this.set(this.ALL[(this.ALL.indexOf(this.of()) + by + n) % n]);
  },

  // (The bar's layout module listens.)
  tell() {
    window.dispatchEvent(new CustomEvent("ZenithLayout", { detail: this.of() }));
  },

  enter(how) {
    const data = Tiler.data();
    if (how === "master" && data) {
      data.zenithBefore ??= this.shape(data.layoutTree); // (back as it was when the space leaves Master)
      this.master(data);
    } else if (how === "scroller") this.absorb();
    else if (how === "monocle") this.solo();
  },

  leave(was) {
    if (was === "monocle") SplitSolo.off();
    if (was === "master") {
      const data = Tiler.data(), before = data?.zenithBefore;
      if (data) delete data.zenithBefore;
      const same = before && this.tabsIn(before).length === data.tabs.length && this.tabsIn(before).every(t => data.tabs.includes(t));
      if (same) this.build(data, before);
    }
    if (was === "scroller") {
      this.clear();
      this.unkeep();
    }
  },

  // (Kept for the other parts' sake: a scroller space.)
  strip(space = this.space()) {
    return this.of(space) === "scroller";
  },

  // A tab that can be a column: not an essential, a pinned tab (folders'
  // too), in a Firefox group or a split, Zen's empty tab or a Glance.
  member(t) {
    return !!t && !t.pinned && !t.closing && !t.hidden && !t.hasAttribute("zen-essential") && !t.hasAttribute("zen-empty-tab") &&
      !t.hasAttribute("zen-glance-tab") && !t.group && !t.splitView;
  },

  // The space's columns' tabs, in the sidebar's order.
  members() {
    return gBrowser.visibleTabs.filter(t => this.member(t));
  },

  // A strip from 0.18.6 or before (a split of more than 4 tabs) back to tabs.
  tidy() {
    const S = Tiler.S;
    for (const data of [...(S?._data ?? [])]) if (data.tabs.length > 4) this.dissolve(data);
  },

  // A split back to its tabs, the one you're on still shown.
  dissolve(data) {
    const S = Tiler.S, i = S._data.indexOf(data), sel = gBrowser.selectedTab;
    if (i < 0) return;
    S.removeGroup(i);
    if (gBrowser.selectedTab !== sel && sel.isConnected) gBrowser.selectedTab = sel;
    Tiler.save();
  },

  // A split's tree as build() takes it: [direction, [tab | shape…], sizes].
  shape(node, id = false) {
    if (node.tab) return id ? node.tab.id : node.tab;
    return [node.direction, node.children.map(c => this.shape(c, id)), node.children.map(c => c.sizeInParent)];
  },

  tabsIn(shape) {
    return Array.isArray(shape) ? shape[1].flatMap(s => this.tabsIn(s)) : [shape];
  },

  kept() {
    try {
      return JSON.parse(Services.prefs.getStringPref(this.KEPT, "") || "{}");
    } catch {
      return {};
    }
  },

  // A scroller space's splits: kept (by tab, across restarts too) to come
  // back when the space leaves the scroller, and meanwhile columns: a
  // split's side-by-side tiles each a column, a stack one stacked column.
  absorb(space = this.space()) {
    const S = Tiler.S, here = new Set(gBrowser.visibleTabs), all = this.kept(), list = all[space] ?? [];
    const splits = (S?._data ?? []).filter(d => d.tabs.some(t => here.has(t)));
    if (!splits.length) return;
    const sel = gBrowser.selectedTab;
    for (const d of splits) {
      const shape = this.shape(d.layoutTree);
      list.push(this.shape(d.layoutTree, true));
      this.dissolve(d);
      const leaves = s => (Array.isArray(s) ? s[1].flatMap(leaves) : [s]);
      const cols = !Array.isArray(shape) ? [[shape]] : shape[0] === "column" ? [leaves(shape)]
        : shape[1].flatMap(k => (Array.isArray(k) && k[0] === "column" ? [leaves(k)] : leaves(k).map(t => [t])));
      for (const col of cols) this.restack(col);
    }
    all[space] = list;
    Services.prefs.setStringPref(this.KEPT, JSON.stringify(all));
    if (sel.isConnected && gBrowser.selectedTab !== sel) gBrowser.selectedTab = sel;
  },

  // Leaving it: those splits back as they were (their tabs still here).
  unkeep(space = this.space()) {
    const all = this.kept(), shapes = all[space] ?? [], S = Tiler.S, sel = gBrowser.selectedTab;
    delete all[space];
    Services.prefs.setStringPref(this.KEPT, JSON.stringify(all));
    const live = s => (Array.isArray(s) ? [s[0], s[1].map(live), s[2]] : document.getElementById(s));
    for (const ids of shapes) {
      try {
        const shape = live(ids), tabs = this.tabsIn(shape);
        if (tabs.length < 2 || tabs.some(t => !t || !this.member(t))) continue;
        S.splitTabs(tabs, undefined, -1, { activate: false });
        const data = Tiler.data(tabs[0]);
        if (data) this.build(data, shape);
      } catch (e) {
        console.error("[Zenith] layout", e);
      }
    }
    if (sel.isConnected && gBrowser.selectedTab !== sel) gBrowser.selectedTab = sel;
  },

  solo() {
    if (SplitSolo.split(gBrowser.selectedTab)) SplitSolo.toggle(true);
  },

  // A split's tabs in order: left to right, top to bottom.
  order(data) {
    const out = [], walk = n => (n.tab ? out.push(n.tab) : n.children?.forEach(walk));
    if (data?.layoutTree) walk(data.layoutTree);
    return out;
  },

  // A split laid out again as `shape`: [direction, [tab | shape…], sizes].
  // Its tiles keep their own nodes; the old tree's splitters go with it.
  build(data, shape) {
    const S = Tiler.S, leaves = new Map();
    let Node = null;
    const walk = n => {
      if (n.tab) leaves.set(n.tab, n);
      else {
        Node ??= n.constructor;
        n.children?.forEach(walk);
      }
    };
    walk(data.layoutTree);
    if (!Node) return false;
    S._removeNodeSplitters?.(data.layoutTree, true);
    const make = (spec, size) => {
      if (!Array.isArray(spec)) {
        const leaf = leaves.get(spec);
        leaf.sizeInParent = size;
        leaf.positionToRoot = null;
        return leaf;
      }
      const [dir, kids, sizes] = spec, node = new Node(dir, size);
      node.children = kids.map((k, i) => make(k, sizes?.[i] ?? 100 / kids.length));
      return node;
    };
    const tree = make(shape, 100);
    tree.positionToRoot = null;
    data.layoutTree = tree;
    if (data.tabs.includes(gBrowser.selectedTab)) S.activateSplitView(data, true);
    else S.applyGridLayout(tree);
    Tiler.save();
    return true;
  },

  /* Master and stack */
  master(data) {
    const tabs = this.order(data);
    const m = tabs.includes(data.zenithMaster) ? data.zenithMaster : tabs[0];
    data.zenithMaster = m;
    const rest = tabs.filter(t => t !== m);
    if (!m || !rest.length) return;
    const ratio = parseInt(Services.prefs.getStringPref("zenith.shell.master-ratio", ""), 10) || 55;
    const col = list => (list.length === 1 ? list[0] : ["column", list]);
    if (Services.prefs.getStringPref("zenith.shell.master", "") === "centred" && rest.length >= 2) {
      const left = rest.filter((_, i) => i % 2 === 1), right = rest.filter((_, i) => i % 2 === 0), side = (100 - ratio) / 2;
      this.build(data, ["row", [col(left), m, col(right)], [side, ratio, side]]);
    } else this.build(data, ["row", [m, col(rest)], [ratio, 100 - ratio]]);
  },

  /* The scroller: a tab's place ({ c: its column's id, w: the column's
     width as a share of the view, h: its height in a stack, f: the width
     before Alt+F }), kept with the session. */
  place(tab) {
    let p = this.places.get(tab);
    if (!p) {
      try {
        p = JSON.parse(SessionStore.getCustomTabValue(tab, this.KEY) || "{}") || {};
      } catch {
        p = {};
      }
      this.places.set(tab, p);
    }
    return p;
  },

  setPlace(tab, change) {
    const p = Object.assign(this.place(tab), change);
    for (const k of Object.keys(p)) if (p[k] == null) delete p[k];
    try {
      if (Object.keys(p).length) SessionStore.setCustomTabValue(tab, this.KEY, JSON.stringify(p));
      else SessionStore.deleteCustomTabValue(tab, this.KEY);
    } catch {}
  },

  // The strip's columns, left to right, each top to bottom: tabs next to
  // each other in the sidebar with the same column id share a column.
  cols(tabs = this.members()) {
    const out = [];
    let last = null;
    for (const t of tabs) {
      const c = this.place(t).c;
      if (c && last?.c === c) last.tabs.push(t);
      else out.push((last = { c, tabs: [t] }));
    }
    return out.map(x => x.tabs);
  },

  colOf(tab) {
    return this.cols().find(c => c.includes(tab)) ?? [tab];
  },

  // The last tile of `tab`'s column (a new column goes after it).
  last(tab) {
    const col = this.colOf(tab);
    return col[col.length - 1];
  },

  // These tabs as one column, stacked in this order, next to each other.
  restack(col) {
    col = col.filter(t => t?.isConnected);
    if (!col.length) return;
    const c = col.length > 1 ? (this.place(col[0]).c || `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`) : null;
    const w = this.place(col[0]).w ?? null;
    for (let i = 0; i < col.length; i++) {
      this.setPlace(col[i], { c, w, h: col.length > 1 ? (this.place(col[i]).h ?? null) : null });
      if (i && col[i].previousElementSibling !== col[i - 1]) gBrowser.moveTabAfter(col[i], col[i - 1]);
    }
  },

  // A tile out of its column: a column of its own (its width kept).
  alone(tab) {
    this.setPlace(tab, { c: null, h: null });
  },

  // Tabs that would have been a split: columns side by side after the
  // first, the last one you're on.
  side(tabs) {
    let after = this.last(tabs[0]);
    for (const t of tabs.slice(1)) {
      this.alone(t);
      if (t !== after) gBrowser.moveTabAfter(t, after);
      after = t;
    }
    gBrowser.selectedTab = tabs[tabs.length - 1];
  },

  share(tab) {
    const p = this.place(tab);
    if (p.f != null) return 1;
    return p.w ?? { third: 1 / 3, half: 1 / 2, twothirds: 2 / 3, full: 1 }[Services.prefs.getStringPref(this.NEW_WIDTH, "")] ?? 1 / 2;
  },

  setShare(col, w) {
    for (const t of col) this.setPlace(t, { w, f: null });
  },

  // The gap between columns: Zen's between a split's tiles.
  gap() {
    const v = parseFloat(getComputedStyle(gBrowser.tabbox ?? document.getElementById("tabbrowser-tabbox")).getPropertyValue("--zen-split-column-gap"));
    return Number.isFinite(v) ? v : 8;
  },

  // Where each column is on the strip, in px: a share of the view less the
  // gaps (two halves and a gap fill it), one gap between columns.
  geometry(cols = this.cols()) {
    const panels = gBrowser.tabpanels, W = panels.clientWidth || 1, H = panels.clientHeight || 1, G = this.gap(), xs = [];
    const ws = cols.map(c => Math.max(48, (W + G) * this.share(c[0]) - G));
    // Too few columns to fill the view: those you haven't sized widen to
    // fill it (Tiling and keys › Columns fill the view), a lone one whole.
    const used = ws.reduce((a, b) => a + b, 0) + G * Math.max(0, ws.length - 1);
    const auto = cols.map((c, i) => (this.place(c[0]).w == null && this.place(c[0]).f == null ? i : -1)).filter(i => i >= 0);
    if (used < W - 1 && auto.length && Services.prefs.getBoolPref(this.FILL, true)) for (const i of auto) ws[i] += (W - used) / auto.length;
    let x = 0;
    for (const w of ws) {
      xs.push(x);
      x += w + G;
    }
    return { W, H, G, cols, ws, xs, total: x - G };
  },

  // niri's view for column i (where the view's left edge is on the strip):
  // fit (the column whole, the view moved as little as it can; kept if it's
  // already whole), centred, or centred only when the column you came from
  // wouldn't fit beside it (on-overflow).
  view(g, i, prev, cur) {
    const { W, ws, xs, cols, G } = g, x = xs[i], w = ws[i];
    const fit = () => {
      if (W <= w) return x;
      if (cur == null) return Math.max(0, Math.min(x, g.total - W));
      if (cur <= x && x + w <= cur + W) return cur;
      return Math.abs(cur - x) <= Math.abs(cur + W - (x + w)) ? x : x + w - W;
    };
    const centred = () => (W <= w ? x : x - (W - w) / 2);
    const mode = Services.prefs.getStringPref(this.FOCUS, "") || "view";
    if (cols.length === 1) return Services.prefs.getBoolPref(this.LONE, false) ? centred() : 0;
    if (mode === "centre") return centred();
    if (mode === "overflow" && prev >= 0 && prev !== i) {
      const s = prev > i ? Math.min(i + 1, cols.length - 1) : Math.max(i - 1, 0);
      const both = (xs[s] < x ? x - xs[s] + w : xs[s] - x + ws[s]) + G;
      return both <= W ? fit() : centred();
    }
    return fit();
  },

  // Is `tab` on the scroller's strip in this space?
  inStrip(tab) {
    return this.of() === "scroller" && this.members().includes(tab);
  },

  // The tiles drawn now (for the mouse).
  shown() {
    return [...gBrowser.tabpanels.querySelectorAll(":scope > .browserSidebarContainer[zenith-col]")]
      .map(b => gBrowser.getTabForBrowser(b.querySelector("browser"))).filter(Boolean);
  },

  // The nearest awake column's tile, right of `tab`'s, then left; any
  // neighbour if none is awake (it wakes as you go to it).
  awake(tab, leaving = [tab]) {
    const cols = this.cols(), ci = cols.findIndex(c => c.includes(tab));
    const up = t => t && !leaving.includes(t) && !t.closing && t.linkedPanel && !t.hasAttribute("pending");
    const col = cols[ci] ?? [];
    const near = col.filter(up);
    if (near.length) return this.tileOf(near);
    for (let d = 1; d < cols.length; d++) {
      for (const j of [ci + d, ci - d]) {
        const t = this.tileOf((cols[j] ?? []).filter(up));
        if (t) return t;
      }
    }
    return this.tileOf((cols[ci + 1] ?? cols[ci - 1] ?? []).filter(t => !leaving.includes(t)));
  },

  // The tile of a column you were on last (niri's column keeps its own).
  tileOf(col) {
    const live = (col ?? []).filter(t => !t.closing);
    return live.reduce((a, b) => ((this.seen.get(b) ?? 0) > (this.seen.get(a) ?? 0) ? b : a), live[0]) ?? null;
  },

  // niri's next tile after closing one: in a stack, the one below (above
  // at the bottom); a column you just opened, the one you came from; else
  // the column on its right, on its left at the end.
  successor(tab, leaving = [tab]) {
    const cols = this.cols(), ci = cols.findIndex(c => c.includes(tab));
    if (ci < 0) return null;
    const ok = t => t && !leaving.includes(t) && !t.closing;
    const col = cols[ci], k = col.indexOf(tab);
    const stacked = [...col.slice(k + 1), ...col.slice(0, k).reverse()].find(ok);
    if (stacked) return stacked;
    const link = this.chain.findLast(c => c.tab === tab);
    if (link && ok(link.from) && this.members().includes(link.from)) return link.from;
    for (let d = 1; d < cols.length; d++) {
      for (const j of [ci + d, ci - d]) {
        const t = this.tileOf((cols[j] ?? []).filter(ok));
        if (t) return t;
      }
    }
    return null;
  },

  // Going to a tile (a key, the mouse): selecting it moves the view.
  go(tab) {
    if (tab && tab !== gBrowser.selectedTab) gBrowser.selectedTab = tab;
    else this.paintSoon();
  },

  /* Drawing the strip: every column in view placed over the page area and
     kept painted, the others as Firefox leaves background tabs; nothing of
     it when the space isn't a scroller, or you're on a tab that isn't a
     column (an essential, a pinned tab, a split). Idempotent: drawn from
     the tabs as they are each time. */
  paintSoon() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      try {
        this.paint();
      } catch (e) {
        console.error("[Zenith] scroller", e);
        this.clear();
      }
    });
  },

  paint() {
    const panels = gBrowser.tabpanels, sel = gBrowser.selectedTab;
    const on = this.of() === "scroller" && !document.documentElement.hasAttribute("inDOMFullscreen") && this.members().includes(sel);
    if (!on) return this.clear();
    const g = this.geometry(), i = g.cols.findIndex(c => c.includes(sel)), space = this.space();
    const was = this.views.get(space), moved = this.focused !== sel;
    const prev = moved && this.focused?.isConnected ? g.cols.findIndex(c => c.includes(this.focused)) : -1;
    let v = this.view(g, i, prev, was);
    // (The strip fills the view when it's long enough: no empty space past
    // its ends, unless the column you're on is kept in the middle.)
    if (g.total >= g.W && (Services.prefs.getStringPref(this.FOCUS, "") || "view") !== "centre") v = Math.min(Math.max(v, 0), g.total - g.W);
    this.views.set(space, v);
    this.focused = sel;
    const dv = was == null ? 0 : v - was;
    const want = new Map(), cards = [], handles = [], wake = [];
    g.cols.forEach((col, j) => {
      const x = g.xs[j] - v, w = g.ws[j];
      const inView = x < g.W - 0.5 && x + w > 0.5;
      // (One sliding out stays drawn until it's out: in the view it leaves.)
      const leaving = !inView && dv && x + dv < g.W - 0.5 && x + dv + w > 0.5;
      if (!inView && !leaving) return;
      const weights = col.map(t => (col.length > 1 ? this.place(t).h ?? 1 : 1)), sum = weights.reduce((a, b) => a + b, 0);
      const room = g.H - g.G * (col.length - 1);
      let y = 0;
      col.forEach((t, k) => {
        const r = { tab: t, x, y, w, h: Math.max(24, (room * weights[k]) / sum) };
        y += r.h + g.G;
        const asleep = t !== sel && (!t.linkedPanel || t.hasAttribute("pending"));
        if (asleep && inView) {
          cards.push(r);
          if (!this.slept.has(t)) wake.push(t);
          return;
        }
        const box = t.linkedBrowser?.closest(".browserSidebarContainer");
        if (box) want.set(box, r);
      });
      if (inView && j < g.cols.length - 1 && x + w < g.W - 1) handles.push({ col, x: x + w, w: g.G });
    });
    panels.setAttribute("zenith-strip", "true");
    for (const box of panels.querySelectorAll(":scope > .browserSidebarContainer[zenith-col]")) if (!want.has(box)) this.unmark(box);
    for (const [box, r] of want) this.mark(box, r, dv);
    this.lay(cards, handles, dv);
    if (wake.length) this.wake(wake);
    // (Drawn once more after a slide: the columns it left behind go.)
    clearTimeout(this.after);
    if (dv) this.after = setTimeout(() => this.paintSoon(), 300 * this.speed());
    // (Peek, over a column, follows it.)
    window.dispatchEvent(new CustomEvent("ZenithStrip"));
  },

  speed() {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--zth-speed")) || 1;
  },

  // A column's tile shown where the strip has it; one coming into view
  // slides in with the strip (from where it was before the view moved).
  mark(box, r, dv) {
    const fresh = !box.hasAttribute("zenith-col"), s = box.style;
    if (fresh) {
      box.setAttribute("zenith-col", "true");
      s.setProperty("transition", "none", "important");
      s.setProperty("--zc-x", `${(r.x + dv).toFixed(1)}px`);
      s.setProperty("--zc-y", `${r.y.toFixed(1)}px`);
      s.setProperty("--zc-w", `${r.w.toFixed(1)}px`);
      s.setProperty("--zc-h", `${r.h.toFixed(1)}px`);
      getComputedStyle(box).transform; // (from there…)
      s.removeProperty("transition");
    }
    s.setProperty("--zc-x", `${r.x.toFixed(1)}px`); // (…to here)
    s.setProperty("--zc-y", `${r.y.toFixed(1)}px`);
    s.setProperty("--zc-w", `${r.w.toFixed(1)}px`);
    s.setProperty("--zc-h", `${r.h.toFixed(1)}px`);
    const b = r.tab.linkedBrowser;
    try {
      if (!b.zenModeActive) b.zenModeActive = true;
      if (!b.docShellIsActive && !document.hidden) b.docShellIsActive = true;
    } catch {}
  },

  unmark(box) {
    box.removeAttribute("zenith-col");
    for (const p of ["--zc-x", "--zc-y", "--zc-w", "--zc-h", "transition"]) box.style.removeProperty(p);
    const tab = gBrowser.getTabForBrowser(box.querySelector("browser")), b = tab?.linkedBrowser;
    if (!b || tab.splitView || tab.hasAttribute("zen-glance-tab")) return;
    try {
      b.zenModeActive = false;
      if (tab !== gBrowser.selectedTab) b.docShellIsActive = false;
    } catch {}
  },

  // Nothing of the strip left: the page area as Firefox has it.
  clear() {
    const panels = gBrowser.tabpanels;
    panels.removeAttribute("zenith-strip");
    for (const box of panels.querySelectorAll(":scope > .browserSidebarContainer[zenith-col]")) this.unmark(box);
    this.lay([], []);
    this.focused = null;
  },

  // Over the strip: a card for each sleeping column in view (a click goes
  // to it, which wakes it) and a handle in each gap (drag: the width of the
  // column on its left; a double click: back to a new column's width).
  lay(cards, handles, dv = 0) {
    if (!cards.length && !handles.length && !this.layer) return;
    const panels = gBrowser.tabpanels;
    if (!this.layer) {
      this.layer = el("div", { id: "zenith-strip-layer" });
      (document.getElementById("zen-main-app-wrapper") ?? document.body).append(this.layer);
    }
    const r = panels.getBoundingClientRect();
    Object.assign(this.layer.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    this.layer.hidden = !cards.length && !handles.length;
    const keep = new Set();
    for (const c of cards) {
      let node = this.cards.get(c.tab);
      if (!node) {
        node = el("div", { class: "zenith-asleep" });
        node.append(el("img", { alt: "" }), el("span", { class: "zenith-asleep-title" }), el("span", { class: "zenith-asleep-note" }));
        node.addEventListener("click", () => c.tab.isConnected && this.go(c.tab));
        this.cards.set(c.tab, node);
        node.style.setProperty("--zc-x", `${(c.x + dv).toFixed(1)}px`);
      }
      keep.add(node);
      const img = node.firstChild, src = c.tab.getAttribute("image") || "";
      if (img.getAttribute("src") !== src) src ? img.setAttribute("src", src) : img.removeAttribute("src");
      node.children[1].textContent = c.tab.label;
      node.children[2].textContent = this.slept.has(c.tab) ? "Asleep · a click wakes it" : "Waking…";
      if (node.parentNode !== this.layer) this.layer.append(node);
      getComputedStyle(node).transform;
      for (const [k, val] of [["x", c.x], ["y", c.y], ["w", c.w], ["h", c.h]]) node.style.setProperty(`--zc-${k}`, `${val.toFixed(1)}px`);
    }
    for (const [tab, node] of this.cards) {
      if (!keep.has(node)) {
        node.remove();
        this.cards.delete(tab);
      }
    }
    this.handles ??= [];
    while (this.handles.length > handles.length) this.handles.pop().remove();
    handles.forEach((h, i) => {
      let node = this.handles[i];
      if (!node) {
        node = el("div", { class: "zenith-strip-gap" });
        node.addEventListener("pointerdown", e => this.gapDrag(e, node));
        node.addEventListener("dblclick", () => {
          this.setShare(node.zenithCol, null);
          this.paintSoon();
        });
        this.handles.push(node);
        this.layer.append(node);
      }
      node.zenithCol = h.col;
      node.style.setProperty("--zc-x", `${h.x.toFixed(1)}px`);
      node.style.setProperty("--zc-w", `${Math.max(h.w, 6).toFixed(1)}px`);
    });
  },

  // Dragging a gap: the column on its left as wide as the pointer says.
  gapDrag(e, node) {
    if (e.button !== 0) return;
    e.preventDefault();
    node.setPointerCapture(e.pointerId);
    const col = node.zenithCol, from = { share: this.share(col[0]), W: gBrowser.tabpanels.clientWidth + this.gap(), heights: [] }, x0 = e.clientX;
    node.setAttribute("dragging", "true");
    const move = ev => this.drag(col[0], from, ev.clientX - x0, 0);
    const up = () => {
      node.removeAttribute("dragging");
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", up);
      node.removeEventListener("lostpointercapture", up);
    };
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", up);
    node.addEventListener("lostpointercapture", up);
  },

  // Columns in view that are asleep: restored a moment after the strip
  // settles (not while it slides past them), unless you put them to sleep.
  wake(tabs) {
    this.waiting = new Set([...(this.waiting ?? []), ...tabs]);
    clearTimeout(this.waking);
    this.waking = setTimeout(() => {
      const list = [...this.waiting], shown = new Set(this.visible());
      this.waiting = null;
      for (const tab of list) {
        if (!tab.isConnected || tab.closing || this.slept.has(tab) || !shown.has(tab)) continue;
        try {
          // (As Zen wakes a split's tiles: the browser in, then SessionStore
          // restores its page, history and scroll.)
          (gBrowser.insertBrowser ?? gBrowser._insertBrowser)?.call(gBrowser, tab);
          gBrowser.tabContainer.dispatchEvent(new CustomEvent("TabSplitViewActivate", { detail: { tabs: [tab], zenith: true } }));
        } catch (e) {
          console.error("[Zenith] a column waking", e);
        }
      }
      this.paintSoon();
    }, 350);
  },

  // The tabs whose columns are in view now.
  visible() {
    if (this.of() !== "scroller" || !this.members().includes(gBrowser.selectedTab)) return [];
    const g = this.geometry(), v = this.views.get(this.space()) ?? 0;
    return g.cols.flatMap((c, j) => (g.xs[j] - v < g.W - 0.5 && g.xs[j] + g.ws[j] - v > 0.5 ? c : []));
  },

  /* The page you're on is never left hidden: after a change of tab or
     layout, anything that would hide it (Zen's split view with no split,
     the strip's marks with the strip off, monocle's with no split, what
     0.18.6's strip left on a page) is taken off, and its page made active. */
  guardSoon() {
    clearTimeout(this.guarding);
    this.guarding = setTimeout(() => this.guard(), 400);
  },

  guard() {
    const sel = gBrowser.selectedTab, panels = gBrowser.tabpanels, box = sel?.linkedBrowser?.closest(".browserSidebarContainer");
    if (!box || sel.closing || document.hidden) return [];
    const fixes = [];
    if (panels.getAttribute("zen-split-view") === "true" && !Tiler.data(sel) && !sel.hasAttribute("zen-glance-tab") && !window.gZenGlanceManager?.getTabOrGlanceParent?.(sel)?.splitView) {
      try {
        Tiler.S?.deactivateCurrentSplitView?.();
      } catch {}
      if (panels.getAttribute("zen-split-view") === "true") panels.removeAttribute("zen-split-view");
      fixes.push("split view");
    }
    if (!panels.hasAttribute("zenith-strip") && panels.querySelector(":scope > [zenith-col]")) {
      for (const b of panels.querySelectorAll(":scope > [zenith-col]")) this.unmark(b);
      fixes.push("strip");
    }
    if (panels.hasAttribute("zenith-solo") && !Tiler.data(sel)) {
      SplitSolo.off();
      fixes.push("monocle");
    }
    for (const b of panels.children) {
      if (b.hasAttribute("zenith-off-strip")) {
        b.removeAttribute("zenith-off-strip");
        fixes.push("0.18.6 strip");
      }
      if (!b.hasAttribute("zen-split") && !b.hasAttribute("zenith-col") && b.style.inset) {
        b.style.removeProperty("inset");
        fixes.push("inset");
      }
    }
    const b = sel.linkedBrowser;
    try {
      if (b && sel.linkedPanel && !b.docShellIsActive) {
        b.docShellIsActive = true;
        fixes.push("inactive");
      }
    } catch {}
    if (fixes.length) {
      console.warn(`[Zenith] the page you're on was hidden (${fixes.join(", ")}): shown again`);
      Services.prefs.setIntPref("zenith.internal.page-guard", Services.prefs.getIntPref("zenith.internal.page-guard", 0) + 1);
    }
    return fixes;
  },

  /* Tiler's hooks: a new tile, focus, moving, the layout's own action */
  insert(tab, anchor) {
    const how = this.of(), S = Tiler.S;
    if (how === "scroller" && this.member(anchor)) {
      // niri: a new column right of the one you're on, and you on it.
      this.alone(tab);
      const after = this.last(anchor);
      if (after !== tab) gBrowser.moveTabAfter(tab, after);
      this.chain.push({ tab, from: anchor, view: this.views.get(this.space()) });
      this.go(tab);
      return true;
    }
    if (how === "master") {
      let data = Tiler.data(anchor);
      if (data && data.tabs.length >= S.MAX_TABS) return Tiler.full(), true;
      if (Tiler.data(tab)) S.removeTabFromGroup(tab);
      if (!data) S.splitTabs([anchor, tab], "vsep", 1);
      else S.splitTabs([anchor, tab], undefined, -1, { activate: false });
      data = Tiler.data(anchor);
      if (!data) return false;
      data.zenithMaster ??= anchor;
      gBrowser.selectedTab = tab;
      this.master(data);
      return true;
    }
    return false;
  },

  // Scroller: Alt+H and Alt+L the column beside (its tile you were on
  // last), Alt+J and Alt+K the tile below or above in the column; nothing
  // past the strip's ends (niri's). Monocle: the tile before or after.
  focus(dir) {
    const how = this.of(), tab = gBrowser.selectedTab;
    if (how === "scroller" && this.member(tab)) {
      const cols = this.cols(), ci = cols.findIndex(c => c.includes(tab)), col = cols[ci] ?? [tab];
      const to = dir === "left" || dir === "right" ? this.tileOf(cols[ci + (dir === "left" ? -1 : 1)]) : col[col.indexOf(tab) + (dir === "up" ? -1 : 1)];
      if (to) this.go(to);
      return true;
    }
    if (how === "monocle") {
      const data = Tiler.data(tab);
      if (!data) return false;
      const order = this.order(data), i = order.indexOf(tab), j = i + (dir === "left" || dir === "up" ? -1 : 1);
      if (j < 0 || j >= order.length) return false;
      gBrowser.selectedTab = order[j];
      return true;
    }
    return false;
  },

  // A column's tiles moved to before (or after) another tab, in order.
  shift(col, ref, before) {
    if (before) for (const t of col) gBrowser.moveTabBefore(t, ref);
    else for (const t of [...col].reverse()) gBrowser.moveTabAfter(t, ref);
  },

  // Scroller: Alt+Shift+H and L move the column, J and K the tile in its
  // column (niri's move-column and move-window).
  move(dir) {
    const tab = gBrowser.selectedTab;
    if (this.of() !== "scroller" || !this.member(tab)) return false;
    const cols = this.cols(), ci = cols.findIndex(c => c.includes(tab)), col = cols[ci];
    if (dir === "left" && ci > 0) this.shift(col, cols[ci - 1][0], true);
    else if (dir === "right" && ci < cols.length - 1) this.shift(col, cols[ci + 1].at(-1), false);
    else if (dir === "up" || dir === "down") {
      const k = col.indexOf(tab), j = k + (dir === "up" ? -1 : 1);
      if (j >= 0 && j < col.length) dir === "up" ? gBrowser.moveTabBefore(tab, col[j]) : gBrowser.moveTabAfter(tab, col[j]);
    }
    this.chain.length = 0;
    this.paintSoon();
    return true;
  },

  // niri's consume-or-expel-window-left/right (Alt+[ and Alt+]): a column of
  // one tile joins the column beside it (at its bottom); a stacked tile
  // leaves its column for a column of its own on that side.
  consumeOrExpel(dir) {
    const tab = gBrowser.selectedTab;
    if (!this.inStrip(tab)) return hint("Scroller: Alt+[ and Alt+] take a tile into the column beside it, or out of its own");
    const cols = this.cols(), ci = cols.findIndex(c => c.includes(tab)), col = cols[ci];
    if (col.length === 1) {
      const target = cols[ci + (dir === "left" ? -1 : 1)];
      if (!target) return;
      this.restack([...target, tab]);
    } else {
      this.alone(tab);
      this.shift([tab], dir === "left" ? col[0] : col.at(-1), dir === "left");
      this.restack(col.filter(t => t !== tab));
    }
    this.chain.length = 0;
    this.paintSoon();
  },

  // niri's consume-into-column (Alt+,): the next column's top tile joins
  // this column; expel-from-column (Alt+.): its bottom tile leaves for a
  // column of its own, right of it. You stay on your tile.
  consume() {
    const tab = gBrowser.selectedTab;
    if (!this.inStrip(tab)) return hint("Scroller: Alt+, takes the next column's top tile into this one");
    const cols = this.cols(), ci = cols.findIndex(c => c.includes(tab)), next = cols[ci + 1];
    if (!next) return;
    this.restack([...cols[ci], next[0]]);
    if (next.length > 1) this.restack(next.slice(1));
    this.paintSoon();
  },

  expel() {
    const tab = gBrowser.selectedTab;
    if (!this.inStrip(tab)) return hint("Scroller: Alt+. makes a column's bottom tile a column of its own");
    const col = this.colOf(tab);
    if (col.length < 2) return;
    const t = col.at(-1);
    this.alone(t);
    this.restack(col.slice(0, -1));
    this.paintSoon();
  },

  // Alt+drag in the scroller (niri's interactive move): onto a column's
  // left or right edge, a column of its own there; its top or bottom, into
  // that column above or below the tile; its middle, the two swap places.
  drop(tab, target, side) {
    if (!this.inStrip(tab) || !this.inStrip(target) || tab === target) return;
    const col = this.colOf(tab), tcol = this.colOf(target);
    if (side === "swap") {
      const a = { ...this.place(tab) }, b = { ...this.place(target) }, tabs = gBrowser.visibleTabs, after = tabs[tabs.indexOf(tab) + 1];
      this.setPlace(tab, { c: b.c ?? null, w: b.w ?? null, h: b.h ?? null, f: b.f ?? null });
      this.setPlace(target, { c: a.c ?? null, w: a.w ?? null, h: a.h ?? null, f: a.f ?? null });
      if (after === target) gBrowser.moveTabBefore(target, tab);
      else {
        gBrowser.moveTabBefore(tab, target);
        if (after) gBrowser.moveTabBefore(target, after);
        else gBrowser.moveTabAfter(target, tabs.at(-1));
      }
    } else if (side === "left" || side === "right") {
      this.alone(tab);
      this.shift([tab], side === "left" ? tcol[0] : tcol.at(-1), side === "left");
      if (col.length > 1) this.restack(col.filter(t => t !== tab));
    } else {
      const list = tcol.filter(t => t !== tab), at = list.indexOf(target) + (side === "bottom" ? 1 : 0);
      list.splice(at, 0, tab);
      if (col.length > 1 && col !== tcol) this.restack(col.filter(t => t !== tab));
      this.setPlace(tab, { w: this.place(list[0]).w ?? null });
      if (list[0] === tab) gBrowser.moveTabBefore(tab, tcol[0]);
      this.restack(list);
    }
    this.chain.length = 0;
    this.go(tab);
    this.paintSoon();
  },

  // A column's width from a drag (Alt+right-drag, a gap): `from` is where
  // it began (its share, the view's width); up and down, a stacked tile's
  // height.
  drag(tab, from, dx, dy) {
    const col = this.colOf(tab);
    const p = Math.min(1, Math.max(0.1, from.share + dx / Math.max(1, from.W)));
    this.setShare(col, p);
    if (col.length > 1 && dy) {
      const H = gBrowser.tabpanels.clientHeight || 1, base = new Map(from.heights), w = t => base.get(t) ?? 1;
      const sum = col.reduce((a, t) => a + w(t), 0), rest = sum - w(tab);
      const n = Math.min(0.9, Math.max(0.1, w(tab) / sum + dy / H));
      for (const t of col) if (t !== tab) this.setPlace(t, { h: (w(t) / rest) * (1 - n) });
      this.setPlace(tab, { h: n });
    }
    this.paintSoon();
  },

  // Where a drag starts from (the mouse's Alt+right-drag).
  dragFrom(tab) {
    return { share: this.share(tab), W: gBrowser.tabpanels.clientWidth + this.gap(), heights: this.colOf(tab).map(t => [t, this.place(t).h]) };
  },

  // niri's center-column (Alt+C).
  centre() {
    const tab = gBrowser.selectedTab;
    if (!this.inStrip(tab)) return hint("Scroller: Alt+C puts the column you're on in the middle");
    const g = this.geometry(), i = g.cols.findIndex(c => c.includes(tab));
    if (g.W > g.ws[i]) this.views.set(this.space(), g.xs[i] - (g.W - g.ws[i]) / 2);
    this.paintSoon();
  },

  // niri's maximize-column (Alt+F in the scroller): the column takes the
  // whole view, and back to its width.
  maximize() {
    const tab = gBrowser.selectedTab;
    if (!this.inStrip(tab)) return false;
    const col = this.colOf(tab), on = this.place(tab).f == null;
    for (const t of col) this.setPlace(t, { f: on ? (this.place(t).w ?? 0) : null });
    hint(on ? "Column: the whole view (Alt+F again: back)" : "Column: back to its width");
    this.paintSoon();
    return true;
  },

  // Resize mode in the scroller: h and l the column's width a tenth of the
  // view at a time, j and k a stacked tile's height (niri's
  // set-column-width and set-window-height ±10%).
  resize(dir) {
    const tab = gBrowser.selectedTab;
    if (!this.inStrip(tab)) return false;
    const col = this.colOf(tab);
    if (dir === "left" || dir === "right") this.setShare(col, Math.min(1, Math.max(0.1, this.share(tab) + (dir === "right" ? 0.1 : -0.1))));
    else if (col.length > 1) {
      const w = t => this.place(t).h ?? 1, sum = col.reduce((a, t) => a + w(t), 0), rest = sum - w(tab);
      const n = Math.min(0.9, Math.max(0.1, w(tab) / sum + (dir === "down" ? 0.1 : -0.1)));
      for (const t of col) if (t !== tab) this.setPlace(t, { h: (w(t) / rest) * (1 - n) });
      this.setPlace(tab, { h: n });
    }
    this.paintSoon();
    return true;
  },

  // Resize mode's = in the scroller: the column back to a new column's
  // width, its tiles even.
  even() {
    const tab = gBrowser.selectedTab;
    if (!this.inStrip(tab)) return false;
    for (const t of this.colOf(tab)) this.setPlace(t, { w: null, f: null, h: null });
    this.paintSoon();
    return true;
  },

  // Alt+M: master, the tile you're on is the master; scroller, the
  // column's next preset width (niri's switch-preset-column-width).
  // Alt+M's widths: niri's presets, and the whole view unless Tiling and
  // keys › Alt+M's column widths leaves it out.
  widths() {
    return Services.prefs.getStringPref("zenith.shell.scroller-widths", "") === "niri" ? this.WIDTHS : [...this.WIDTHS, 1];
  },

  action() {
    const how = this.of(), tab = gBrowser.selectedTab;
    if (how === "master") {
      const data = Tiler.data(tab);
      if (!data) return hint("Master: a split's tile becomes the master");
      data.zenithMaster = tab;
      return this.master(data);
    }
    if (how === "scroller" && this.inStrip(tab)) {
      const all = this.widths(), now = this.share(tab), p = all.find(w => w > now + 0.01) ?? all[0];
      this.setShare(this.colOf(tab), p);
      hint(`Column: ${{ 33: "a third", 50: "half", 67: "two thirds", 100: "the whole" }[Math.round(p * 100)]} of the view`);
      return this.paintSoon();
    }
    hint(`${this.NAMES[how]}: Alt+M does nothing here (in master, the master; in the scroller, a column's width)`);
  },
};

// The session as written (Firefox's file and Zen's own), for every window
// of this run, cleaned once: a split of more than 4 tabs, or one whose tab
// count doesn't match, is saved as its plain tabs.
function sessionSaneOnce() {
  const MAX = 4;
  const window1 = data => {
    const tabs = data?.tabs ?? [], groups = data?.groups ?? [], splits = data?.splitViews ?? [];
    const count = new Map(), inGroup = new Map();
    for (const t of tabs) {
      if (t.splitViewId) count.set(t.splitViewId, (count.get(t.splitViewId) ?? 0) + 1);
      if (t.groupId) inGroup.set(t.groupId, (inGroup.get(t.groupId) ?? 0) + 1);
    }
    const known = new Set(splits.map(x => x.id)), bad = new Set([...count.keys()].filter(id => !known.has(id)));
    for (const x of splits) if ((count.get(x.id) ?? 0) > MAX || (count.get(x.id) ?? 0) !== x.numberOfTabs) bad.add(x.id);
    const badGroups = new Set(groups.filter(g => g.splitView && (inGroup.get(g.id) ?? 0) > MAX).map(g => g.id));
    if (!bad.size && !badGroups.size) return 0;
    for (const t of tabs) {
      if (bad.has(t.splitViewId)) delete t.splitViewId;
      if (badGroups.has(t.groupId)) delete t.groupId;
    }
    if (data.splitViews) data.splitViews = splits.filter(x => !bad.has(x.id));
    if (data.groups) data.groups = groups.filter(g => !badGroups.has(g.id));
    if (Array.isArray(data.splitViewData)) data.splitViewData = data.splitViewData.filter(d => !badGroups.has(d.groupId) && !((d.tabs?.length ?? 0) > MAX));
    return bad.size + badGroups.size;
  };
  const clean = state => {
    if (Services.prefs.getBoolPref("zenith.internal.strip-save-raw", false)) return state; // (tools/checks: as 0.18.5 saved it)
    let n = 0;
    try {
      for (const w of [...(state?.windows ?? []), ...(state?._closedWindows ?? [])]) n += window1(w);
      if (state?.splitViewData || state?.tabs) n += window1(state); // (Zen's sidebar data)
    } catch (e) {
      console.error("[Zenith] the session's strips", e);
    }
    if (n) Services.prefs.setIntPref("zenith.internal.strip-saved", (Services.prefs.getIntPref("zenith.internal.strip-saved", 0) || 0) + 1);
    return state;
  };
  const wrap = (owner, name) => {
    const orig = owner?.[name];
    if (typeof orig !== "function" || orig.zenithSane) return;
    const fn = function (state, ...rest) {
      return orig.call(this, clean(state), ...rest);
    };
    fn.zenithSane = true;
    owner[name] = fn;
  };
  try {
    wrap(ChromeUtils.importESModule("moz-src:///browser/components/sessionstore/SessionFile.sys.mjs").SessionFile, "write");
  } catch (e) {
    console.error("[Zenith] the session's strips (Firefox's file)", e);
  }
  try {
    wrap(ChromeUtils.importESModule("resource:///modules/zen/ZenSessionManager.sys.mjs").ZenSessionStore, "saveState");
  } catch (e) {
    console.error("[Zenith] the session's strips (Zen's file)", e);
  }
}

// The element in the window an event happened on, and where: a page in
// Zen's own process (the start page) sends its events from its own
// document, measured from its own corner.
function inWindow(e) {
  const t = e.target;
  if (!t?.ownerDocument || t.ownerDocument === document) return t;
  const top = (e.view ?? t.ownerDocument.defaultView)?.top;
  return top?.docShell?.chromeEventHandler ?? gBrowser.browsers.find(b => !b.isRemoteBrowser && b.contentWindow === top) ?? t;
}
function pointIn(e) {
  const d = e.target?.ownerDocument;
  return !d || d === document ? [e.clientX, e.clientY] : [e.screenX - window.mozInnerScreenX, e.screenY - window.mozInnerScreenY];
}

/* Resizing a split by its handle (Zen's): it settles on a third, half or
   two thirds as it passes one (Shift held: anywhere), and the two sizes
   show beside the pointer while you drag. */
const SplitFeel = {
  SNAPS: [100 / 3, 50, 200 / 3],
  NEAR: 2, // % of the split either side of a snap

  init() {
    const S = Tiler.S;
    if (!S?.applyGridLayout || S.zenithApply) return;
    const apply = (S.zenithApply = S.applyGridLayout);
    S.applyGridLayout = function (node, ...rest) {
      try {
        if (SplitFeel.drag?.node === node) SplitFeel.snap();
      } catch (e) {
        console.error("[Zenith] split handle", e);
      }
      return apply.call(this, node, ...rest);
    };
    const move = e => {
      if (!this.drag) return;
      this.drag.free = e.shiftKey;
      this.drag.at = [e.clientX, e.clientY];
    };
    const up = () => {
      if (!this.drag) return;
      this.drag.handle.removeAttribute("zenith-dragging");
      this.drag = null;
      this.label?.remove();
      this.label = null;
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", up, true);
      Tiler.save();
    };
    const down = e => {
      const handle = e.target;
      if (e.button !== 0 || !handle?.classList?.contains("zen-split-view-splitter") || !handle.parentSplitNode) return;
      this.drag = { handle, node: handle.parentSplitNode, i: parseInt(handle.getAttribute("gridIdx"), 10), free: e.shiftKey, at: [e.clientX, e.clientY] };
      handle.setAttribute("zenith-dragging", "true");
      window.addEventListener("mousemove", move, true);
      window.addEventListener("mouseup", up, true);
    };
    window.addEventListener("mousedown", down, true);
    onUnload(() => {
      up();
      S.applyGridLayout = apply;
      delete S.zenithApply;
      window.removeEventListener("mousedown", down, true);
    });
  },

  snap() {
    const d = this.drag, kids = d.node.children, a = kids?.[d.i], b = kids?.[d.i + 1];
    if (!a || !b) return;
    const edge = kids.slice(0, d.i + 1).reduce((sum, k) => sum + k.sizeInParent, 0);
    const near = d.free ? null : this.SNAPS.find(t => Math.abs(t - edge) < this.NEAR);
    if (near != null && a.sizeInParent + near - edge > 5 && b.sizeInParent - near + edge > 5) {
      a.sizeInParent += near - edge;
      b.sizeInParent -= near - edge;
    }
    if (!this.label) {
      this.label = el("div", { id: "zenith-split-size" });
      (document.getElementById("zen-main-app-wrapper") ?? document.body).append(this.label);
    }
    // (Each tile's share of the split's room, as you see them side by side.)
    const left = (100 * a.sizeInParent) / (a.sizeInParent + b.sizeInParent);
    this.label.textContent = `${Math.round(left)} : ${Math.round(100 - left)}${near != null ? "  ·  snapped" : ""}`;
    this.label.style.left = `${d.at[0] + 14}px`;
    this.label.style.top = `${d.at[1] + 14}px`;
  },
};

const ShellMouse = {
  init() {
    window.ZenithMouse = this; // (tools/checks)
    const down = e => this.down(e);
    this.onMove = e => this.move(e);
    this.onUp = e => this.up(e);
    const menu = e => this.menu(e);
    const wheel = e => this.wheel(e);
    window.addEventListener("mousedown", down, true);
    window.addEventListener("contextmenu", menu, true);
    window.addEventListener("wheel", wheel, { capture: true, passive: true });
    const follow = e => this.follow(e);
    const read = () => {
      const P = Services.prefs;
      this.on = P.getBoolPref(SHELL.MOUSE, true);
      this.wheelOn = P.getBoolPref(SHELL.WHEEL, true);
      // Firefox's own Alt+wheel (a step back or forward in history) would
      // happen as well: set to nothing while the Shell has Alt+wheel.
      Bridge.apply("shell-wheel", { "mousewheel.with_alt.action": this.wheelOn ? 0 : null });
      const followOn = P.getBoolPref(SHELL.FOLLOW, false);
      if (followOn !== !!this.following) {
        this.following = followOn;
        if (followOn) gBrowser.tabpanels.addEventListener("mousemove", follow, { passive: true });
        else gBrowser.tabpanels.removeEventListener("mousemove", follow);
      }
      LinkClicks.update();
    };
    const prefs = [SHELL.MOUSE, SHELL.WHEEL, SHELL.FOLLOW];
    for (const p of prefs) Services.prefs.addObserver(p, read);
    onUnload(() => {
      for (const p of prefs) Services.prefs.removeObserver(p, read);
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("contextmenu", menu, true);
      window.removeEventListener("wheel", wheel, { capture: true });
      gBrowser.tabpanels.removeEventListener("mousemove", follow);
      this.end();
    });
    read();
  },

  // The tab whose tile is under the pointer (a split's, or a scroller's column).
  tileAt(target) {
    const box = target?.closest?.(".browserSidebarContainer"), browser = box?.querySelector("browser");
    const tab = browser && gBrowser.getTabForBrowser(browser);
    return tab && (Tiler.data(tab) || box.hasAttribute("zenith-col")) ? tab : null;
  },

  // The tiles a drag can land on: the split's, or the strip's in view.
  tiles(p) {
    return p.strip ? Layouts.shown() : p.data?.tabs ?? [];
  },

  down(e) {
    if (!this.on || !e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || (e.button !== 0 && e.button !== 2) || !ShellKeys.free()) return;
    const tab = this.tileAt(inWindow(e));
    if (!tab) return;
    const [x, y] = pointIn(e);
    this.press = { tab, data: Tiler.data(tab), strip: Layouts.inStrip(tab), button: e.button, x, y, box: Tiler.box(tab) };
    window.addEventListener("mousemove", this.onMove, true);
    window.addEventListener("mouseup", this.onUp, true);
  },

  move(e) {
    const p = this.press;
    if (!p) return;
    if (!(e.buttons & (p.button === 2 ? 2 : 1))) return this.end();
    const at = pointIn(e);
    if (!p.going) {
      if (Math.hypot(at[0] - p.x, at[1] - p.y) < 5) return;
      this.start(p);
    }
    p.at = at;
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null;
      if (this.press?.going) this.press.button === 2 ? this.resizing() : this.aiming();
    });
  },

  start(p) {
    p.going = true;
    gBrowser.selectedTab = p.tab;
    // The rest of the drag is the window's: a sheet over the tiles takes it.
    const panels = gBrowser.tabpanels.getBoundingClientRect();
    this.sheet = el("div", { id: "zenith-tile-drag", kind: p.button === 2 ? "resize" : "move" });
    this.sheet.style.inset = `${panels.top}px ${innerWidth - panels.right}px ${innerHeight - panels.bottom}px ${panels.left}px`;
    this.aim = el("div", { id: "zenith-tile-aim" });
    this.sheet.append(this.aim);
    (document.getElementById("zen-main-app-wrapper") ?? document.body).append(this.sheet);
    this.esc = e => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.end(true);
    };
    window.addEventListener("keydown", this.esc, true);
    // (The scroller: a column's own width, a stacked tile's own height.)
    if (p.button === 2 && p.strip) {
      p.from = Layouts.dragFrom(p.tab);
      return;
    }
    if (p.button === 2) {
      const leaf = Tiler.leaf(p.data, p.tab);
      p.across = Tiler.edge(leaf, "row", p.x > p.box.left + p.box.width / 2);
      p.updown = Tiler.edge(leaf, "column", p.y > p.box.top + p.box.height / 2);
    }
  },

  // Over another tile: its middle swaps the two, an edge puts this tile there.
  aiming() {
    const p = this.press, [x, y] = p.at;
    p.target = null;
    for (const t of this.tiles(p)) {
      const b = t !== p.tab && Tiler.box(t);
      if (!b || x < b.left || x > b.right || y < b.top || y > b.bottom) continue;
      const fx = (x - b.left) / b.width, fy = (y - b.top) / b.height;
      const near = Math.min(fx, 1 - fx, fy, 1 - fy);
      const side = near > 0.3 ? "swap" : near === fx ? "left" : near === 1 - fx ? "right" : near === fy ? "top" : "bottom";
      p.target = { tab: t, side };
      this.aim.setAttribute("label", { swap: "Swap", left: "To its left", right: "To its right",
                                       top: p.strip ? "Stack above" : "Above it", bottom: p.strip ? "Stack below" : "Below it" }[side]);
      const s = this.sheet.getBoundingClientRect();
      const r = { left: b.left - s.left, top: b.top - s.top, width: b.width, height: b.height };
      if (side === "right") r.left += r.width / 2;
      if (side === "bottom") r.top += r.height / 2;
      if (side === "left" || side === "right") r.width /= 2;
      if (side === "top" || side === "bottom") r.height /= 2;
      Object.assign(this.aim.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      break;
    }
    this.aim.toggleAttribute("show", !!p.target);
  },

  resizing() {
    const p = this.press, [x, y] = p.at;
    if (p.strip) return Layouts.drag(p.tab, p.from, x - p.x, y - p.y);
    if (p.across) Tiler.shift(p.across, ((x - p.x) / p.across.px) * 100);
    if (p.updown) Tiler.shift(p.updown, ((y - p.y) / p.updown.px) * 100);
    if (p.across || p.updown) Tiler.S.applyGridLayout(p.data.layoutTree);
  },

  up(e) {
    const p = this.press;
    if (!p || e.button !== p.button) return;
    if (p.going) {
      e.preventDefault();
      e.stopPropagation();
      // (Aimed again where it's let go: the last frame may be a move behind.)
      p.at = pointIn(e);
      if (p.button === 0) this.aiming();
      if (p.button === 0 && p.target) {
        try {
          if (p.strip) Layouts.drop(p.tab, p.target.tab, p.target.side);
          else if (p.target.side === "swap") {
            SplitReorder.swap(p.tab, p.target.tab);
            gBrowser.selectedTab = p.tab;
          } else Tiler.place(p.tab, p.target.tab, p.target.side);
        } catch (err) {
          console.error("[Zenith] Shell: Alt+drag", err);
        }
      }
      if (p.button === 2 && !p.strip) Tiler.save();
      // (The right-click menu that follows a right-drag stays shut.)
      this.dragged = p.button === 2 ? performance.now() : 0;
    }
    this.end();
  },

  end(cancel = false) {
    const p = this.press;
    if (cancel && p?.going && p.strip && p.from) Layouts.drag(p.tab, p.from, 0, 0);
    else if (cancel && p?.going && p.button === 2) {
      if (p.across) Tiler.shift(p.across, 0);
      if (p.updown) Tiler.shift(p.updown, 0);
      Tiler.S?.applyGridLayout(p.data.layoutTree);
    }
    this.press = null;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = null;
    window.removeEventListener("mousemove", this.onMove, true);
    window.removeEventListener("mouseup", this.onUp, true);
    if (this.esc) window.removeEventListener("keydown", this.esc, true);
    this.esc = null;
    this.sheet?.remove();
    this.sheet = this.aim = null;
  },

  // The right-click menu stays shut during an Alt+right press (some systems
  // open it as the button goes down) and just after a right-drag (Windows
  // opens it as the button comes up). A plain Alt+right-click on Windows
  // still gets its menu.
  menu(e) {
    if (this.press?.button === 2 || performance.now() - (this.dragged ?? 0) < 600) {
      e.preventDefault();
      e.stopPropagation();
      this.dragged = 0;
    }
  },

  // A notch (or a trackpad's worth) a space; Firefox's own Alt+wheel is
  // off meanwhile, so nothing needs stopping here (a passive listener:
  // scrolling never waits on it).
  wheel(e) {
    if (!this.wheelOn || !e.altKey || e.ctrlKey || e.metaKey || !ShellKeys.free()) return;
    // Alt with a sideways wheel (or Alt+Shift+wheel): along the scroller's strip.
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      if (!Layouts.inStrip(gBrowser.selectedTab)) return;
      const now = performance.now(), d = e.deltaX || e.deltaY;
      if (now - (this.stripAt ?? 0) < 160 || !d) return;
      this.stripAt = now;
      Layouts.focus(d > 0 ? "right" : "left");
      return;
    }
    const now = performance.now();
    if (now - (this.wheelAt ?? 0) > 400) this.wheelSum = 0;
    this.wheelAt = now;
    this.wheelSum = (this.wheelSum ?? 0) + (e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY);
    if (Math.abs(this.wheelSum) < 40 || now - (this.switched ?? 0) < 180) return;
    this.switched = now;
    window.gZenWorkspaces?.changeWorkspaceShortcut?.(this.wheelSum > 0 ? 1 : -1);
    this.wheelSum = 0;
  },

  // Focus follows the mouse (Tiling and keys › off by default): a tile rested on
  // for a moment is the one you're on.
  follow(e) {
    const tab = this.tileAt(e.target);
    clearTimeout(this.followTimer);
    if (!tab || tab === gBrowser.selectedTab || this.press) return;
    this.followTimer = setTimeout(() => {
      if (tab.isConnected && ((Tiler.data(tab) && Tiler.data(tab) === Tiler.data()) || Layouts.shown().includes(tab))) gBrowser.selectedTab = tab;
    }, 150);
  },
};

/* Clicking a link with keys (Tiling and keys › Mouse): each key combo does one thing,
   Zen's Glance, Peek, a tile beside this one, or nothing of Zenith's. The
   page's helper (plus/pages/peek-link.sys.mjs) answers the click before
   Zen or Firefox do: Firefox's Ctrl+click opens a tab, and Zen's Glance
   only answers a click with one or three keys held, so neither could have
   Ctrl+Alt. AltGr (the right Alt on layouts that have one) is Ctrl+Alt.
   While Zenith answers clicks, Zen's own Glance key moves to the Windows
   key through the Bridge (given back once every combo is "nothing").
   Pages are told what to do (they can't read Zenith's settings), and
   whether an Alt+press is the window's (Alt+drag). */
const LinkClicks = {
  // combo · what it does unless changed
  COMBOS: { alt: "glance", "alt-shift": "tile", "ctrl-alt": "peek", "ctrl-shift": "nothing" },

  pref(combo) {
    return `zenith.links.${combo}`;
  },

  read() {
    const out = {}, peek = Services.prefs.getBoolPref("zenith.peek.enabled", true);
    for (const [combo, def] of Object.entries(this.COMBOS)) {
      const v = Services.prefs.getStringPref(this.pref(combo), "") || def;
      out[combo] = v === "peek" && !peek ? "nothing" : v;
    }
    return out;
  },

  update() {
    const combos = this.read();
    Services.ppmm.sharedData.set("zenith-link-clicks", { combos, press: !!ShellMouse.on });
    Services.ppmm.sharedData.flush();
    // (Zen's own link keys, on a combo Zenith answers, set to nothing: Glance's
    // to the Windows key, Zen 1.25's Alt+click split and Ctrl+Alt+click
    // Little Zen to none, so one click never does two things.)
    const used = combo => !!combos[combo] && combos[combo] !== "nothing";
    Bridge.apply("link-clicks", {
      "zen.glance.activation-method": Object.values(combos).some(v => v !== "nothing") ? "meta" : null,
      "zen.splitView.link-activation-method": used("alt") ? "none" : null,
      "zen.little-window.link-activation-method": used("ctrl-alt") ? "none" : null,
    });
  },

  // 0.13's two settings (Peek's keys, the Shell's tile keys) become the
  // combos they amounted to, the tile winning Alt+Shift as it did.
  migrate() {
    const P = Services.prefs, OLD_PEEK = "zenith.plus.peek-click", OLD_TILE = "zenith.shell.tile-click";
    // (0.13's Peek gave Zen's Glance key back through its own bridge.)
    Bridge.apply("peek-click", { "zen.glance.activation-method": null });
    if (!P.prefHasUserValue(OLD_PEEK) && !P.prefHasUserValue(OLD_TILE)) return;
    const tile = P.getStringPref(OLD_TILE, "") || "alt-shift";
    const peek = P.getStringPref(OLD_PEEK, "") || (tile === "alt-shift" ? "ctrl-alt" : "alt-shift");
    const map = { alt: "glance", "alt-shift": "nothing", "ctrl-alt": "nothing", "ctrl-shift": "nothing" };
    if (peek === "alt") map.alt = "peek";
    else if (peek === "alt-swap") Object.assign(map, { alt: "peek", "alt-shift": "glance" });
    else if (peek in map) map[peek] = "peek";
    if (tile in map) map[tile] = "tile";
    for (const [combo, v] of Object.entries(map)) {
      if (v === this.COMBOS[combo]) P.clearUserPref(this.pref(combo));
      else P.setStringPref(this.pref(combo), v);
    }
    P.clearUserPref(OLD_PEEK);
    P.clearUserPref(OLD_TILE);
  },

  init() {
    window.ZenithLinkClicks = this; // for tools/checks
    this.migrate();
    const update = () => this.update();
    const prefs = [...Object.keys(this.COMBOS).map(c => this.pref(c)), "zenith.peek.enabled"];
    for (const p of prefs) Services.prefs.addObserver(p, update);
    onUnload(() => {
      for (const p of prefs) Services.prefs.removeObserver(p, update);
    });
    this.update();
  },
};

/* Spaces as i3's workspaces: Alt+1…0 goes there, Alt+Shift+1…0 sends the
   tab (you stay), Alt+` goes back to the one before. */
const ShellSpaces = {
  init() {
    const W = window.gZenWorkspaces;
    if (!W?.addChangeListeners) return;
    this.now = W.activeWorkspace;
    this.onChange = () => {
      const id = W.activeWorkspace;
      if (id && id !== this.now) [this.prev, this.now] = [this.now, id];
    };
    W.addChangeListeners(this.onChange);
    onUnload(() => W.removeChangeListeners?.(this.onChange));
  },

  list() {
    return window.gZenWorkspaces?.getWorkspaces?.() ?? [];
  },

  go(n) {
    const s = this.list()[n - 1];
    if (!s) return hint(`There's no space ${n}`);
    if (s.uuid !== gZenWorkspaces.activeWorkspace) gZenWorkspaces.changeWorkspaceWithID(s.uuid);
  },

  send(n) {
    const s = this.list()[n - 1], tab = gBrowser.selectedTab;
    if (!s) return hint(`There's no space ${n}`);
    if (tab.getAttribute("zen-workspace-id") === s.uuid || tab.hasAttribute("zen-essential")) return;
    if (Tiler.data(tab)) Tiler.S.removeTabFromGroup(tab);
    gZenWorkspaces.moveTabToWorkspace(tab, s.uuid);
    hint(`Sent to ${s.name || `space ${n}`}`);
  },

  last() {
    if (this.prev && this.list().some(s => s.uuid === this.prev)) gZenWorkspaces.changeWorkspaceWithID(this.prev);
  },
};

const ShellTabs = {
  // Putting the tab you're on to sleep (Zenith's key, Zen's or Firefox's
  // Unload): the nearest awake tab is shown, after it in the sidebar, else
  // before it; not simply the next one, which would wake to be shown.
  init() {
    const unload = gBrowser.explicitUnloadTabs;
    if (!unload) return;
    gBrowser.explicitUnloadTabs = function (tabs, ...rest) {
      try {
        // A scroller's column sleeps where it is, the strip as it was: you
        // go to the nearest awake column first. (Firefox's own unloading
        // treats a split as one: it would leave the whole strip.)
        const list = [].concat(tabs ?? []), columns = list.filter(t => Layouts.inStrip(t) && t.linkedPanel);
        if (columns.length) {
          ShellTabs.sleepColumns(columns);
          const others = list.filter(t => !columns.includes(t));
          if (!others.length) return Promise.resolve();
          tabs = others;
        }
        const sel = gBrowser.selectedTab, to = tabs?.includes?.(sel) && !Tiler.data(sel) ? ShellTabs.next(sel, tabs) : null;
        if (to) gBrowser.selectedTab = to;
      } catch (e) {
        console.error("[Zenith] unload", e);
      }
      return unload.call(this, tabs, ...rest);
    };
    onUnload(() => (gBrowser.explicitUnloadTabs = unload));
  },

  next(tab, leaving = [tab]) {
    const list = gBrowser.visibleTabs.filter(t => !t.closing && !t.hasAttribute("zen-empty-tab") && !t.hasAttribute("zen-glance-tab"));
    const awake = t => !leaving.includes(t) && !!t.linkedPanel && !t.hasAttribute("pending");
    const i = list.indexOf(tab);
    return list.slice(i + 1).find(awake) ?? list.slice(0, Math.max(0, i)).reverse().find(awake) ?? null;
  },

  unload(tabs) {
    if (typeof gBrowser.explicitUnloadTabs === "function") gBrowser.explicitUnloadTabs(tabs);
    else for (const t of tabs) gBrowser.discardBrowser(t, true);
  },

  // Scroller columns to sleep: the one you're on hands over to the nearest
  // awake column (right first, as niri's next column), then each sleeps.
  sleepColumns(columns) {
    const sel = gBrowser.selectedTab;
    if (columns.includes(sel)) {
      const to = Layouts.awake(sel, columns) ?? this.next(sel, columns);
      if (!to) return hint("It's the only tab here: there's nothing to show instead");
      gBrowser.selectedTab = to;
    }
    for (const t of columns) {
      try {
        Layouts.slept.add(t);
        if (t !== gBrowser.selectedTab && t.linkedPanel && !t.hasAttribute("pending")) gBrowser.discardBrowser(t, true);
      } catch (e) {
        console.error("[Zenith] a column to sleep", e);
      }
    }
  },

  sleep() {
    const tab = gBrowser.selectedTab;
    if (Layouts.inStrip(tab)) return this.sleepColumns([tab]);
    if (Tiler.data(tab)) return hint("A tile on screen can't sleep");
    const to = this.next(tab) ?? gBrowser._findTabToBlurTo?.(tab);
    if (!to || to === tab) return hint("Your only tab can't sleep");
    gBrowser.selectedTab = to;
    this.unload([tab]);
  },

  // The space's other tabs (not this split's, nor one playing sound).
  sleepOthers() {
    const keep = new Set(Tiler.data()?.tabs ?? [gBrowser.selectedTab]);
    const tabs = gBrowser.visibleTabs.filter(t => !keep.has(t) && !t.closing && t.linkedPanel && !t.hasAttribute("pending")
                                                   && !t.soundPlaying && !t.hasAttribute("zen-empty-tab"));
    this.unload(tabs);
    hint(tabs.length ? `${tabs.length} tab${tabs.length === 1 ? "" : "s"} asleep` : "Nothing else to put to sleep");
  },
};

/* The scratchpad: tabs you call up over everything and send away again
   (Slack, music, a chat), as i3's. A tab sent there floats (Float a tab)
   and its float window is put away; Alt+- shows it, or the next one, and
   puts it away again. Away is off the screen for a float above its Zen
   window (it has no taskbar button, so nothing shows), minimised for one
   above every app; either way its page rests, as a background tab does.
   (Firefox won't hide a window outright: r80.) */
const Scratchpad = {
  shown(win) {
    return !win.zenithScratchAway;
  },

  show(win, on) {
    try {
      const browser = win.gBrowser?.selectedBrowser;
      if (!on) {
        win.zenithScratchAway = true;
        if (win.zenithFloatMode === "all") win.minimize();
        else {
          win.zenithScratchAt = [win.screenX, win.screenY];
          win.moveTo(-32000, -32000);
        }
        if (browser) browser.docShellIsActive = false;
        return;
      }
      win.zenithScratchAway = false;
      if (win.windowState === win.STATE_MINIMIZED) win.restore();
      if (win.zenithScratchAt) win.moveTo(...win.zenithScratchAt);
      win.zenithScratchAt = null;
      if (browser) browser.docShellIsActive = true;
      win.setTimeout(() => win.focus(), 0); // (as Float a tab does: once it's back on screen)
    } catch (e) {
      console.error("[Zenith] scratchpad", e);
    }
  },

  // The main window's scratchpad floats.
  list(home = window.zenithFloatFrom ?? window) {
    const out = [];
    for (const w of Services.wm.getEnumerator("navigator:browser")) {
      if (!w.closed && w.zenithFloatFrom === home && w.zenithScratchpad) out.push(w);
    }
    return out;
  },

  async send() {
    if (window.zenithFloatFrom) return hint("Already floating: Alt+- hides it");
    const tab = gBrowser.selectedTab;
    if (!Services.prefs.getBoolPref(FloatTab.PREF, true)) return hint("The scratchpad floats tabs: Tools › Float a tab is off");
    const win = await FloatTab.float(tab, { focus: false });
    if (!win) return hint("This tab can't go to the scratchpad");
    win.zenithScratchpad = true; // (the float puts itself away once it's in place)
    hint(`In the scratchpad: ${ShellKeys.pretty(ShellKeys.combos.get("scratchpad")) || "Alt+-"} brings it back`);
  },

  toggle() {
    const home = window.zenithFloatFrom ?? window, list = this.list(home);
    if (!list.length) return hint("The scratchpad is empty (Alt+Shift+- sends a tab there)");
    const open = list.find(w => this.shown(w));
    if (open) {
      this.show(open, false);
      home.focus();
      return;
    }
    this.i = ((this.i ?? -1) + 1) % list.length;
    this.show(list[this.i], true);
  },
};

/* Alt+Shift+E and Alt+Shift+R ask first, in a bar across the top as
   i3-nagbar does. */
const Nagbar = {
  ask(kind) {
    this.close();
    const bar = (this.bar = el("div", { id: "zenith-nagbar", role: "alertdialog" }));
    const text = el("span"), yes = el("button", { type: "button" }), no = el("button", { type: "button" });
    text.textContent = kind === "quit" ? "Quit Zen?" : "Restart Zen? Your tabs come back as they are.";
    yes.textContent = kind === "quit" ? "Yes, quit" : "Yes, restart";
    no.textContent = "Cancel (Esc)";
    bar.append(text, yes, no);
    (document.getElementById("zen-main-app-wrapper") ?? document.body).append(bar);
    yes.addEventListener("click", () => this.go(kind));
    no.addEventListener("click", () => this.close());
    this.esc = e => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.close();
    };
    window.addEventListener("keydown", this.esc, true);
    // (Enter answers only once the button has the focus: a page's own
    // Enter can't quit Zen.)
    yes.focus();
    this.timer = setTimeout(() => this.close(), 10000);
  },

  close() {
    this.bar?.remove();
    this.bar = null;
    if (this.esc) window.removeEventListener("keydown", this.esc, true);
    this.esc = null;
    clearTimeout(this.timer);
  },

  go(kind) {
    this.close();
    if (kind === "quit") return window.goQuitApplication ? goQuitApplication() : Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit);
    if (window.canQuitApplication && !canQuitApplication("restart")) return;
    Services.prefs.setBoolPref("browser.sessionstore.resume_session_once", true);
    Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit | Ci.nsIAppStartup.eRestart);
  },
};

/* Alt+Shift+/: every key, the Shell's and Zenith's others, on one sheet
   (Hyprland's keybind viewer). Any key or a click puts it away. */
const KeySheet = {
  // Every key there is, as it's set now, by group (also about:zenith-help's).
  groups() {
    const groups = new Map();
    const add = (group, combo, label) => {
      if (!combo) return;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push([combo, label]);
    };
    const K = ShellKeys, plain = n => K.combos.get(n) === K.byName.get(n)[1];
    const spacesPlain = K.LIST.filter(e => /^(space|send)-/.test(e[0])).every(e => plain(e[0]));
    for (const [name, , label, group] of K.LIST) {
      if (spacesPlain && /^(space|send)-/.test(name)) continue;
      add(group, K.pretty(K.combos.get(name)), label);
    }
    if (spacesPlain) {
      add("Spaces", "Alt+1 … 0", "Go to that space");
      add("Spaces", "Alt+Shift+1 … 0", "Send the tab to that space (you stay)");
    }
    // Zenith's other keys, as about:keyboard has them.
    for (const [id, label] of ZenithKeys.OWN) add("Zenith", ZenithKeys.shown(id), label);
    const DOES = { glance: "Zen's Glance", peek: "Peek", tile: "A new tile" };
    for (const [combo, v] of Object.entries(LinkClicks.read())) {
      if (DOES[v]) add("Mouse", `${{ alt: "Alt", "alt-shift": "Alt+Shift", "ctrl-alt": "Ctrl+Alt", "ctrl-shift": "Ctrl+Shift" }[combo]}+click`, `A link in ${DOES[v]}`.replace("in A new", "as a new"));
    }
    add("Mouse", "Alt+drag", "A tile onto another (middle: swap; edge: there)");
    add("Mouse", "Alt+right-drag", "Resize a tile");
    add("Mouse", "Alt+wheel", "The next or previous space");
    return groups;
  },

  toggle() {
    if (this.node) return this.close();
    const node = (this.node = el("div", { id: "zenith-keysheet", role: "dialog", "aria-label": "Keys" }));
    const groups = this.groups(), K = ShellKeys;
    const head = el("div", { class: "zth-ks-head" });
    head.textContent = ShellModes.passthrough ? "Keys (passthrough is on: only Alt+P works)" : K.on ? "Keys" : "Keys (the Shell's keys are off: Settings › Zenith › Shell)";
    node.append(head);
    const cols = el("div", { class: "zth-ks-cols" });
    for (const [group, rows] of groups) {
      const box = el("section");
      const h = el("h3");
      h.textContent = group;
      box.append(h);
      for (const [combo, label] of rows) {
        const row = el("div", { class: "zth-ks-row" }), k = el("kbd"), t = el("span");
        k.textContent = combo;
        t.textContent = label;
        row.append(k, t);
        box.append(row);
      }
      cols.append(box);
    }
    node.append(cols);
    (document.getElementById("zen-main-app-wrapper") ?? document.body).append(node);
    this.away = e => {
      if (e.type === "keydown" && ["Alt", "Shift", "Control", "Meta"].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.close();
    };
    window.addEventListener("keydown", this.away, true);
    node.addEventListener("mousedown", this.away);
  },

  close() {
    if (this.away) window.removeEventListener("keydown", this.away, true);
    this.away = null;
    this.node?.remove();
    this.node = null;
  },
};

/* --- Readable sidebar text: light or dark by what's really behind it ----------------
   Zen picks light or dark text from a space's colour alone, but what the
   sidebar shows is that colour over Zenith's glass and the wallpaper: a
   light colour over a dark desktop came out dark on dark (and the other
   way round). Zenith looks at the sidebar as it's drawn (a small picture of
   a strip of it, the middle brightness, so text and the tab you're on don't
   count) and sets its text, and the bar's, to whichever reads better. Only
   when a space's colours, the wallpaper, the window's place on it or its
   material change (about 5 ms each time). Settings › Theme › Sidebar text:
   "As Zen decides" hands it back. */
const InkContrast = {
  PREF: "zenith.plus.ink",

  init() {
    const soon = () => this.soon();
    const mo = new MutationObserver(soon);
    mo.observe(root, { attributes: true, attributeFilter: ["style", "zen-should-be-dark-mode", "zen-compact-mode", "zenith-wallpaper"] });
    const palette = new MutationObserver(() => this.measure(true));
    palette.observe(root, { attributes: true, attributeFilter: ["zenith-palette"] });
    this.media = window.matchMedia("(prefers-color-scheme: dark)");
    this.media.addEventListener("change", soon);
    for (const t of ["ZenithWallpaperDrawn", "activate", "sizemodechange"]) window.addEventListener(t, soon);
    for (const p of [this.PREF, "zenith.plus.material-windows"]) Services.prefs.addObserver(p, soon);
    onUnload(() => {
      mo.disconnect();
      palette.disconnect();
      this.media.removeEventListener("change", soon);
      for (const t of ["ZenithWallpaperDrawn", "activate", "sizemodechange"]) window.removeEventListener(t, soon);
      for (const p of [this.PREF, "zenith.plus.material-windows"]) Services.prefs.removeObserver(p, soon);
      clearTimeout(this.timer);
    });
    window.ZenithInk = this; // for tools/checks
    this.soon();
  },

  soon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.measure(), 400);
  },

  sig() {
    return [root.style.getPropertyValue("--zen-primary-color"), root.getAttribute("zen-should-be-dark-mode"), root.getAttribute("zen-compact-mode"),
            Wallpaper.sig, Wallpaper.at, this.media.matches, Services.prefs.getStringPref("zenith.plus.material-windows", "")].join("|");
  },

  measure(force = false) {
    if (Services.prefs.getStringPref(this.PREF, "") === "zen") {
      root.removeAttribute("zenith-ink");
      this.last = null;
      return null;
    }
    const pal = root.getAttribute("zenith-palette");
    if (pal) {
      const ink = pal === "light" ? "dark" : "light";
      if (root.getAttribute("zenith-ink") !== ink) root.setAttribute("zenith-ink", ink);
      this.last = null;
      return { ink, palette: pal };
    }
    if (document.hidden) return null;
    const sig = this.sig();
    if (sig === this.last && !force) return null;
    // The sidebar, or (hidden away in compact mode) the bar, which sits on the same colours.
    const side = gNavToolbox.getBoundingClientRect();
    const box = side.width > 40 && side.right > 40 ? side : document.querySelector(".zenith-bar")?.getBoundingClientRect();
    if (!box?.width) return null;
    this.last = sig;
    try {
      // A strip down its right third (the tabs' text sits to the left), a tenth the size.
      const k = 0.1, x = box.left + box.width * 0.62, w = box.width * 0.3;
      const c = (this.canvas ??= document.createElementNS(HTML_NS, "canvas"));
      c.width = Math.max(1, Math.ceil(w * k));
      c.height = Math.max(1, Math.ceil(box.height * k));
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.setTransform(k, 0, 0, k, 0, 0);
      // (Behind a see-through window: the system's own backdrop, about.)
      ctx.drawWindow(window, x, box.top, w, box.height, this.media.matches ? "rgb(32,32,32)" : "rgb(243,243,243)");
      const d = ctx.getImageData(0, 0, c.width, c.height).data, L = [];
      const lin = v => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      for (let i = 0; i < d.length; i += 4) L.push(0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]));
      L.sort((a, b) => a - b);
      const mid = L[L.length >> 1];
      // White or black text, whichever has the more contrast.
      const ink = 1.05 / (mid + 0.05) >= (mid + 0.05) / 0.05 ? "light" : "dark";
      root.setAttribute("zenith-ink", ink);
      return { ink, luminance: mid };
    } catch (e) {
      console.error("[Zenith] sidebar text", e);
      return null;
    }
  },
};

/* --- Site appearance: pages dark or light, at a click -------------------------------
   After Zen-Site-Appearance-Toggle (MIT, by ravenothere). Pages follow
   Firefox's own Website appearance (Settings › General), which this sets: a
   click goes from automatic to the opposite of what pages show now, and a
   click again back to automatic. A space can have its own (dark or light),
   set as you go there; a space without one goes back to automatic if the
   one you left had set it. The bar's button (right-click: this space's),
   the Dash, and :appearance in the switcher. */
const SiteAppearance = {
  // Firefox's Website appearance: 0 dark, 1 light, 2 (its own default) as
  // the browser is (Zen's window scheme: a palette's, else the system's),
  // 3 as the system is.
  PREF: "layout.css.prefers-color-scheme.content-override",
  AUTO: "zenith.plus.appearance-auto", // what automatic follows: "browser" (the default) or "system"
  GLOBAL: "zenith.internal.appearance.global", // your choice where a space has none of its own: "dark", "light" or none
  SPACES: "zenith.internal.appearance.spaces", // { space: "dark" | "light" }

  forced() {
    if (!Services.prefs.prefHasUserValue(this.PREF)) return null;
    return { 0: "dark", 1: "light" }[Services.prefs.getIntPref(this.PREF, 2)] ?? null;
  },

  follows() {
    return Services.prefs.getStringPref(this.AUTO, "") === "system" ? "system" : "browser";
  },

  // Windows' own light or dark (Settings › Personalisation › Colours).
  systemDark() {
    if (Services.appinfo.OS === "WINNT") {
      try {
        const key = Cc["@mozilla.org/windows-registry-key;1"].createInstance(Ci.nsIWindowsRegKey);
        key.open(key.ROOT_KEY_CURRENT_USER, "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", key.ACCESS_READ);
        try {
          return key.readIntValue("AppsUseLightTheme") === 0;
        } finally {
          key.close();
        }
      } catch {}
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  },

  // Dark on automatic? (The window's own media query answers for the
  // browser's frame, not its pages, so it's worked out here.)
  autoDark() {
    if (this.follows() === "browser") {
      const zen = Services.prefs.getIntPref("zen.view.window.scheme", 2);
      if (zen === 0) return true;
      if (zen === 1) return false;
    }
    return this.systemDark();
  },

  isDark() {
    const f = this.forced();
    return f ? f === "dark" : this.autoDark();
  },

  // Why automatic is dark or light now.
  reason() {
    const os = Services.appinfo.OS === "WINNT" ? "Windows" : "your system", dark = this.autoDark() ? "dark" : "light";
    if (this.follows() === "system") return `${os} is ${dark}`;
    const zen = Services.prefs.getIntPref("zen.view.window.scheme", 2);
    if (zen === 2) return `${os} is ${dark} (the browser follows it)`;
    return root.hasAttribute("zenith-palette") ? `your palette is ${dark}` : `Zen is set to ${dark}`;
  },

  // For tooltips: what pages are now, why, and what's done for sites that
  // don't listen (and whether this one is left alone).
  describe(host = (() => {
    try {
      return gBrowser.currentURI?.host ?? "";
    } catch {
      return "";
    }
  })()) {
    const f = this.forced(), here = this.space() !== "auto" ? " (this space's own)" : "";
    const now = f ? `Pages: ${f}${here}` : `Pages: ${this.autoDark() ? "dark" : "light"}, automatic: ${this.reason()}`;
    const how = Services.prefs.getStringPref(this.FORCE, "") || "invert";
    const done = how === "off" ? "sites only asked" : this.alone(host) ? "this site left alone"
      : how === "palette" ? "every page in your palette's colours" : "sites that don't follow are inverted";
    return `${now} · ${done}`;
  },

  // A site left alone (never inverted), or not.
  alone(host) {
    host = (host ?? "").replace(/^www\./, "");
    const list = Services.prefs.getStringPref("zenith.plus.appearance-skip", "").split(",").map(s => s.trim().replace(/^www\./, "")).filter(Boolean);
    return !!host && list.some(s => host === s || host.endsWith(`.${s}`));
  },

  leaveAlone(host, on) {
    host = (host ?? "").replace(/^www\./, "");
    if (!host) return;
    const P = Services.prefs, list = P.getStringPref("zenith.plus.appearance-skip", "").split(",").map(s => s.trim()).filter(Boolean)
      .filter(s => s.replace(/^www\./, "") !== host);
    if (on) list.push(host);
    if (list.length) P.setStringPref("zenith.plus.appearance-skip", list.join(", "));
    else P.clearUserPref("zenith.plus.appearance-skip");
  },

  write(mode) {
    const P = Services.prefs;
    if (mode === "dark") P.setIntPref(this.PREF, 0);
    else if (mode === "light") P.setIntPref(this.PREF, 1);
    else if (this.follows() === "system") P.setIntPref(this.PREF, 3);
    else P.clearUserPref(this.PREF);
  },

  global() {
    return Services.prefs.getStringPref(this.GLOBAL, "") || "auto";
  },

  // Your choice, wherever a space has none of its own.
  set(mode) {
    if (mode === "dark" || mode === "light") Services.prefs.setStringPref(this.GLOBAL, mode);
    else Services.prefs.clearUserPref(this.GLOBAL);
    if (this.space() === "auto") this.write(mode);
  },

  // A click: the opposite of what pages show now, again automatic; in a
  // space with its own, that space's.
  toggle() {
    const next = this.forced() ? "auto" : this.isDark() ? "light" : "dark";
    if (this.space() !== "auto") this.setSpace(next);
    else this.set(next);
    hint(this.describe());
  },

  spaces() {
    try {
      return JSON.parse(Services.prefs.getStringPref(this.SPACES, "") || "{}");
    } catch {
      return {};
    }
  },

  // This space's own (or "auto": none).
  space(uuid = window.gZenWorkspaces?.activeWorkspace) {
    return this.spaces()[uuid] ?? "auto";
  },

  setSpace(mode, uuid = window.gZenWorkspaces?.activeWorkspace) {
    if (!uuid) return;
    const all = this.spaces();
    if (mode === "dark" || mode === "light") all[uuid] = mode;
    else delete all[uuid];
    if (Object.keys(all).length) Services.prefs.setStringPref(this.SPACES, JSON.stringify(all));
    else Services.prefs.clearUserPref(this.SPACES);
    if (uuid === window.gZenWorkspaces?.activeWorkspace) this.write(mode === "dark" || mode === "light" ? mode : this.global());
  },

  FORCE: "zenith.plus.appearance-force", // "recolour" (the default), "invert", "palette" or "off"

  // Pages set dark or light, beyond asking them: inverted where they don't
  // follow (a helper in each page: plus/pages/appearance-force.sys.mjs), or
  // every page in the palette's colours (Firefox's own colour override,
  // through the bridge: yours come back when pages are automatic again).
  force() {
    const P = Services.prefs, how = P.getStringPref(this.FORCE, "") || "recolour", mode = this.forced() ?? (this.isDark() ? "dark" : "light");
    // The page helper, both halves (its page half can't read text settings:
    // the browser half decides), registered once it's wanted (inverting, or
    // sites left alone out of the palette's colours); every page of this
    // window is told at once, no reload needed.
    if (how !== "off") {
      this.helper ??= PageActors.url("appearance-force.sys.mjs").then(url => {
        try {
          ChromeUtils.registerWindowActor("ZenithForce", {
            parent: { esModuleURI: url }, child: { esModuleURI: url, events: { DOMContentLoaded: {}, pageshow: {}, load: { capture: true } } },
            matches: ["*://*/*", "file:///*"], safeForUntrustedWebProcess: true,
          });
        } catch (e) {
          if (e.name !== "NotSupportedError") console.error("[Zenith] pages dark or light", e); // (another window registered it)
        }
      });
    }
    this.helper?.then(() => {
      for (const tab of gBrowser.tabs) {
        if (tab.hasAttribute("pending")) continue;
        try {
          tab.linkedBrowser?.browsingContext?.currentWindowGlobal?.getActor("ZenithForce").sendAsyncMessage("update");
        } catch {}
      }
    });
    // (Only the window in front: the colour settings are shared.)
    if (Services.wm.getMostRecentWindow("navigator:browser") !== window) return;
    const PAL = getComputedStyle(root), pal = n => PAL.getPropertyValue(`--zth-pal-${n}`).trim();
    const own = root.getAttribute("zenith-palette") === mode;
    const colours = mode === "dark"
      ? { bg: own ? pal("base") : "#1c1b22", fg: own ? pal("text") : "#fbfbfe", link: own ? pal("accent") : "#8c8cff", seen: own ? pal("second") : "#c88cff" }
      : { bg: own ? pal("base") : "#ffffff", fg: own ? pal("text") : "#15141a", link: own ? pal("accent") : "#0060df", seen: own ? pal("second") : "#551a8b" };
    const on = how === "palette" && !!mode;
    Bridge.apply("appearance-palette", {
      "browser.display.document_color_use": on ? 2 : null,
      "browser.display.use_system_colors": on ? false : null,
      ...Object.fromEntries(["", ".dark"].flatMap(dark => [
        [`browser.display.background_color${dark}`, on ? colours.bg : null],
        [`browser.display.foreground_color${dark}`, on ? colours.fg : null],
        [`browser.anchor_color${dark}`, on ? colours.link : null],
        [`browser.visited_color${dark}`, on ? colours.seen : null],
      ])),
    });
  },

  init() {
    const W = window.gZenWorkspaces, P = Services.prefs;
    window.ZenithAppearance = this; // the bar, the Dash, the switcher, tools/checks
    const force = () => this.force();
    // (What automatic is follows these: the palette, Zen's scheme, Windows'.)
    const FORCE = [this.FORCE, this.PREF, this.AUTO, "zenith.palette", "zenith.plus.appearance-skip", "zen.view.window.scheme", "browser.theme.toolbar-theme"];
    for (const p of FORCE) P.addObserver(p, force);
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", force);
    onUnload(() => {
      for (const p of FORCE) P.removeObserver(p, force);
      scheme.removeEventListener("change", force);
    });
    force();
    // (0.15: dark or light set before there was a choice of your own.)
    if (!P.prefHasUserValue(this.GLOBAL) && this.forced() && this.space() === "auto") P.setStringPref(this.GLOBAL, this.forced());
    // Automatic now follows the other one: pages on automatic too.
    const follows = () => !this.forced() && this.write("auto");
    P.addObserver(this.AUTO, follows);
    onUnload(() => P.removeObserver(this.AUTO, follows));
    if (!this.forced()) this.write("auto");
    if (!W?.addChangeListeners) return;
    this.here = W.activeWorkspace;
    // Another space: its own, else your choice.
    this.onChange = () => {
      const id = W.activeWorkspace;
      if (!id || id === this.here) return;
      this.here = id;
      const own = this.space(id);
      this.write(own !== "auto" ? own : this.global());
    };
    W.addChangeListeners(this.onChange);
    onUnload(() => W.removeChangeListeners?.(this.onChange));
  },
};

/* --- The rice file (plus/pages/rice.mjs): ~/.config/zenith/zenith.conf ---------------
   Read as Zen starts when there's one (one look at whether it's there
   otherwise), on Alt+Shift+C, and when the window comes back to the front
   after another app saved it. A setting it holds, changed on the settings
   page, is changed in the file too (or, Tiling and keys › The rice file, locked). */
const RiceLoader = {
  init() {
    window.ZenithRice = this; // the Shell's Alt+Shift+C, the settings page, tools/checks
    const commandset = document.createXULElement("commandset");
    for (const [id, run] of [["zenith-rice-export-command", () => this.export()], ["zenith-rice-reload-command", () => this.reload(true)],
                             ["zenith-rice-open-command", () => this.open()]]) {
      const c = document.createXULElement("command");
      c.id = id;
      c.addEventListener("command", run);
      commandset.append(c);
    }
    root.append(commandset);
    // (The first window reads it; the settings are shared.)
    const first = [...Services.wm.getEnumerator("navigator:browser")].length <= 1;
    const front = () => Services.wm.getMostRecentWindow("navigator:browser") === window;
    const back = async () => front() && this.m && (await this.m.Rice.changed()) && this.reload(true);
    const changed = (s, t, name) => front() && this.m?.Rice.written(name);
    window.addEventListener("activate", back);
    Services.prefs.addObserver("zenith.", changed);
    onUnload(() => {
      window.removeEventListener("activate", back);
      Services.prefs.removeObserver("zenith.", changed);
      commandset.remove();
    });
    IOUtils.exists(this.path).then(there => there && first && this.reload(false)).catch(() => {});
  },

  get path() {
    const home = Services.prefs.getStringPref("zenith.internal.rice.home", "") || Services.dirsvc.get("Home", Ci.nsIFile).path;
    return PathUtils.join(home, ".config", "zenith", "zenith.conf");
  },

  async mod() {
    return (this.m ??= await import(await BarLoader.page("rice.mjs")));
  },

  async reload(tell = false) {
    try {
      await (await this.mod()).Rice.load(tell);
    } catch (e) {
      console.error("[Zenith] zenith.conf", e);
    }
  },

  // The settings page: is this setting the file's, and locked?
  holds(name) {
    try {
      const held = JSON.parse(Services.prefs.getStringPref("zenith.internal.rice.held", "") || "[]");
      if (!held.includes(name)) return null;
      return Services.prefs.getStringPref("zenith.rice.mode", "") === "locked" ? "locked" : "written";
    } catch {
      return null;
    }
  },

  async export() {
    try {
      const m = await this.mod();
      if (await IOUtils.exists(this.path)) {
        const copy = `${this.path}.${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.bak`;
        await IOUtils.copy(this.path, copy);
      }
      await m.exportFile(this.path);
      await this.reload(false);
      hint(`Your setup is in ${this.path}`);
    } catch (e) {
      console.error("[Zenith] zenith.conf: writing", e);
    }
  },

  async open() {
    if (!(await IOUtils.exists(this.path))) return this.export();
    const { FileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");
    try {
      new FileUtils.File(this.path).launch();
    } catch {
      new FileUtils.File(this.path).reveal();
    }
  },
};

/* --- The overview, on demand (plus/pages/overview.mjs) ---------------------------------
   Alt+O, the bar's overview button, or the hot corner (Tiling and keys › The hot
   corner): a few transparent pixels in a corner of the window that open it
   when the pointer is pushed there, as niri's and GNOME's. */
/* --- The rice picker (plus/pages/rice-picker.mjs), on demand ----------------
   Alt+Shift+P, the Dash's Looks tile, Settings › Theme. And the font
   (Theme › Font): one, for the whole browser, or your system's. */
const RicePicker = {
  init() {
    window.ZenithLooks = this; // the Dash, tools/checks (window.ZenithRice is the rice file)
    const commandset = document.createXULElement("commandset"), command = document.createXULElement("command");
    command.id = "zenith-rice-picker";
    command.addEventListener("command", () => this.toggle());
    const menus = document.createXULElement("command");
    menus.id = "zenith-menu-items";
    menus.addEventListener("command", () => this.toggle("menus"));
    commandset.append(command, menus);
    root.append(commandset);
    const font = () => {
      const f = Services.prefs.getStringPref("zenith.core.font", "").trim().replace(/["\\;{}]/g, "");
      root.toggleAttribute("zenith-font", !!f);
      if (f) root.style.setProperty("--zth-ui-font", `"${f}", system-ui, sans-serif`);
      else root.style.removeProperty("--zth-ui-font");
    };
    Services.prefs.addObserver("zenith.core.font", font);
    onUnload(() => Services.prefs.removeObserver("zenith.core.font", font));
    font();
  },

  async toggle(category) {
    try {
      this.mod ??= await import(await BarLoader.page("rice-picker.mjs"));
      return this.mod.Picker.toggle(category);
    } catch (e) {
      console.error("[Zenith] rice picker", e);
    }
  },

  // At a category (and, in Bars, one bar: a bar's right-click menu).
  async open(category, bar) {
    try {
      this.mod ??= await import(await BarLoader.page("rice-picker.mjs"));
      return this.mod.Picker.open(category, bar);
    } catch (e) {
      console.error("[Zenith] rice picker", e);
    }
  },
};

const OverviewLoader = {
  CORNER: "zenith.overview.corner", // top-left (the default), top-right, bottom-left, bottom-right, off

  init() {
    window.ZenithOverview = this; // the Shell's Alt+O, the bar, tools/checks
    const corner = () => this.corner();
    Services.prefs.addObserver(this.CORNER, corner);
    onUnload(() => {
      Services.prefs.removeObserver(this.CORNER, corner);
      this.spot?.remove();
    });
    corner();
  },

  async toggle() {
    try {
      this.mod ??= await import(await BarLoader.page("overview.mjs"));
      this.mod.toggle();
    } catch (e) {
      console.error("[Zenith] overview", e);
    }
  },

  get open() {
    return !!this.mod?.isOpen();
  },

  corner() {
    const where = Services.prefs.getStringPref(this.CORNER, "") || "top-left";
    this.spot?.remove();
    this.spot = null;
    if (where === "off" || window.zenithFloatFrom || root.hasAttribute("popup-window")) return;
    const spot = (this.spot = el("div", { id: "zenith-hot-corner", corner: where }));
    let wait = null;
    spot.addEventListener("mouseenter", () => {
      clearTimeout(wait);
      wait = setTimeout(() => spot.matches(":hover") && !this.open && this.toggle(), 70);
    });
    spot.addEventListener("mouseleave", () => clearTimeout(wait));
    (document.getElementById("zen-main-app-wrapper") ?? document.body).append(spot);
  },
};

/* --- The Dash, on demand (plus/pages/dash.mjs) --------------------------------------
   Alt+N, or the bar's clock: imported the first time it opens. */
const DashLoader = {
  async toggle(anchor = null) {
    // (It opens where Bars › Where the Dash opens says, whatever asked.)
    try {
      this.mod ??= await import(await BarLoader.page("dash.mjs"));
      this.mod.toggle({ anchor, Bridge });
    } catch (e) {
      console.error("[Zenith] Dash", e);
    }
  },
};
window.ZenithDash = DashLoader; // the bar's clock, tools/checks

/* --- Where the sidebar is (Settings › Bars › The sidebar) ---------------------------
   Shown (as Zen has it); on hover (Zen's compact mode); or hidden (compact
   mode with its edge hover off: Ctrl+L and Ctrl+Alt+S still bring it), for
   tabs in a bar. Works with or without a bar. Compact mode as it was is
   kept and given back with "Shown". */
const SidebarMode = {
  PREF: "zenith.sidebar",
  KEPT: "zenith.internal.bar.compact-before",

  init() {
    // Zen opens the sidebar on hover (or its toolbar) when the pointer
    // leaves the window within 10px of an edge. An edge with a hiding bar
    // of Zenith's is that bar's.
    const C = window.gZenCompactModeManager, crossed = C?._getCrossedEdge;
    if (crossed) {
      C._getCrossedEdge = function (x, y, element, ...rest) {
        const edge = crossed.call(this, x, y, element, ...rest);
        if (element && element !== root) return edge;
        return edge && (root.getAttribute("zenith-bar-hides") ?? "").split(" ").includes(edge) ? undefined : edge;
      };
      onUnload(() => (C._getCrossedEdge = crossed));
    }
    const apply = () => this.apply();
    Services.prefs.addObserver(this.PREF, apply);
    onUnload(() => Services.prefs.removeObserver(this.PREF, apply));
    this.apply();
  },

  apply() {
    if (window.zenithFloatFrom || root.hasAttribute("popup-window")) return;
    const P = Services.prefs, C = window.gZenCompactModeManager, how = P.getStringPref(this.PREF, "") || "hover";
    if (how === "shown") {
      Bridge.apply("bar-tabs", { "zen.view.compact.show-sidebar-and-toolbar-on-hover": null });
      if (!C || !P.prefHasUserValue(this.KEPT)) return;
      const was = P.getStringPref(this.KEPT, "") === "true";
      P.clearUserPref(this.KEPT);
      if (C.preference !== was) C.preference = was;
      return;
    }
    Bridge.apply("bar-tabs", { "zen.view.compact.show-sidebar-and-toolbar-on-hover": how === "hidden" ? false : null });
    if (!C) return;
    if (!P.prefHasUserValue(this.KEPT)) P.setStringPref(this.KEPT, String(C.preference));
    if (!C.preference) C.preference = true;
  },
};

/* --- Zenith Shell's bar: imported only while it's on ---------------------------
   The bar (Settings › Bar) is plus/pages/bar.mjs, imported into this window
   when it's on and stopped when it's off, so with the bar off none of it
   runs or is even read. A change to what's in it rebuilds it; its look
   changes in place. Not in a floating tab's window. */
const BarLoader = {
  EDGES: ["top", "bottom", "left", "right"],
  // What a bar can show, by the name its list uses, and how the settings
  // page's editor names it.
  MODULES: [
    ["launcher", "Switcher button"], ["spaces", "Spaces"], ["mode", "The Shell's mode (resize, passthrough)"],
    ["title", "The tab you're on"], ["tabs", "This space's tabs"], ["media", "What's playing"], ["downloads", "Downloads"],
    ["timers", "Timers"], ["trackers", "Trackers blocked"], ["weather", "Weather"], ["memory", "Memory the browser uses"],
    ["appearance", "Pages dark or light"], ["extensions", "Extensions"], ["clock", "Clock"],
    ["buttons", "The window's buttons"], ["power", "Power menu"], ["layout", "The layout (monocle, dwindle, master, scroller)"], ["overview", "Overview button"],
  ],
  // Each edge's list until you make your own: start | middle | end (top |
  // middle | bottom on the left and right), as waybar's modules-left,
  // modules-center and modules-right.
  DEFAULTS: {
    top: "launcher,spaces,mode|title|media,downloads,timers,trackers,appearance,extensions,clock,buttons",
    bottom: "spaces,mode|tabs|downloads,timers,clock",
    left: "launcher,spaces,mode|tabs|downloads,appearance,clock,power",
    right: "launcher,spaces,mode|tabs|downloads,appearance,clock,power",
  },
  get REBUILD() {
    return [...this.EDGES.flatMap(e => [`zenith.bar.${e}`, `zenith.bar.${e}.modules`, `zenith.bar.display-${e}`]),
            ...this.EDGES.map(e => `zenith.bar.${e}.icons`), "zenith.bar.side-width", "zenith.bar.icons", "zenith.bar.fullscreen"];
  },

  on(edge) {
    return !["", "off"].includes(Services.prefs.getStringPref(`zenith.bar.${edge}`, ""));
  },

  // An edge's modules: { left, centre, right }, names only Zenith knows.
  lists(edge) {
    const known = new Set(this.MODULES.map(m => m[0]));
    const list = Services.prefs.getStringPref(`zenith.bar.${edge}.modules`, "") || this.DEFAULTS[edge];
    const [l = "", c = "", r = ""] = list.split("|");
    const names = part => part.split(",").map(x => x.trim()).filter(x => known.has(x));
    return { left: names(l), centre: names(c), right: names(r) };
  },

  migrate() {
    const P = Services.prefs, OLD = "zenith.bar.position", TABS = "zenith.bar.tabs";
    // A module's name written twice over ("overviewoverview"): that module;
    // a name no module has, or one already in the bar: left out.
    const known = new Set(this.MODULES.map(m => m[0]));
    for (const e of this.EDGES) {
      const pref = `zenith.bar.${e}.modules`, was = P.getStringPref(pref, ""), seen = new Set();
      if (!was) continue;
      const fix = x => (known.has(x) ? x : x.match(/^(.+?)\1+$/)?.[1] ?? x);
      const now = was.split("|").map(part => part.split(",").map(x => fix(x.trim())).filter(x => known.has(x) && !seen.has(x) && seen.add(x)).join(",")).join("|");
      if (now !== was) P.setStringPref(pref, now);
    }
    // 0.18.8's five looks: Bare is Islands with nothing behind them, Strip
    // is Docked, Minimal is Text.
    const LOOKS = { bare: "islands", strip: "docked", minimal: "text" };
    for (const pref of ["zenith.bar.style", ...this.EDGES.map(e => `zenith.bar.${e}.style`)]) {
      const was = P.getStringPref(pref, "");
      if (!LOOKS[was]) continue;
      P.setStringPref(pref, LOOKS[was]);
      if (was === "bare") P.setStringPref(pref.replace(/style$/, "opacity"), "0");
    }
    // 0.17's "hides until reached" (a switch): 0.18's way it shows.
    for (const e of this.EDGES) {
      const old = `zenith.bar.hide-${e}`;
      if (!P.prefHasUserValue(old)) continue;
      if (P.getBoolPref(old, false) && !P.prefHasUserValue(`zenith.bar.display-${e}`)) P.setStringPref(`zenith.bar.display-${e}`, "hide");
      P.clearUserPref(old);
    }
    // 0.15.0's "The bar" (where) and "Where tabs are": the edges' bars and
    // the sidebar's setting, as they amounted to.
    if (P.prefHasUserValue(OLD) || P.prefHasUserValue(TABS)) {
      const pos = P.getStringPref(OLD, ""), tabs = P.getStringPref(TABS, "") || "sidebar";
      if (pos === "both") {
        P.setStringPref("zenith.bar.top", "status");
        P.setStringPref("zenith.bar.bottom", "tabs");
      } else if (pos === "top" || pos === "bottom") P.setStringPref(`zenith.bar.${pos}`, tabs === "bar" ? "both" : "status");
      if (tabs !== "sidebar") P.setStringPref("zenith.sidebar", tabs === "bar" ? "hidden" : "hover");
      P.clearUserPref(OLD);
      P.clearUserPref(TABS);
    }
    // 0.15.1's Status, Tabs or Both on each edge, with the modules switched
    // on or off for every bar and the window's buttons: each bar's own list.
    const TOGGLES = { launcher: ["launcher", true], media: ["media", true], downloads: ["downloads", true], timers: ["timers", true],
                      privacy: ["trackers", true], weather: ["weather", false], resources: ["memory", false],
                      appearance: ["appearance", true], tray: ["extensions", true] };
    const old = this.EDGES.filter(e => ["status", "tabs", "both"].includes(P.getStringPref(`zenith.bar.${e}`, "")));
    const had = n => (P.prefHasUserValue(`zenith.bar.${n}`) ? P.getBoolPref(`zenith.bar.${n}`, TOGGLES[n][1]) : TOGGLES[n][1]);
    if (old.length) {
      const what = Object.fromEntries(old.map(e => [e, P.getStringPref(`zenith.bar.${e}`, "")]));
      const buttonsAs = P.getStringPref("zenith.bar.buttons", "") || "window";
      const powerAt = buttonsAs === "power" ? ["top", "right", "left", "bottom"].find(e => what[e] === "status" || what[e] === "both") : null;
      for (const edge of old) {
        const vertical = edge === "left" || edge === "right", status = what[edge] !== "tabs";
        const left = status ? [had("launcher") && "launcher", "spaces", "mode"] : [];
        const right = status ? ["media", "downloads", "timers", "privacy", "weather", "resources", "appearance", "tray"]
          .filter(had).map(n => TOGGLES[n][0]).concat("clock") : [];
        const centre = what[edge] !== "status" ? ["tabs"] : !vertical && P.getStringPref("zenith.bar.title", "") !== "off" ? ["title"] : [];
        if (edge === "top" && buttonsAs === "window") right.push("buttons");
        if (edge === powerAt) right.push("power");
        P.setStringPref(`zenith.bar.${edge}.modules`, [left.filter(Boolean), centre, right].map(x => x.join(",")).join("|"));
        P.setStringPref(`zenith.bar.${edge}`, "on");
      }
    }
    for (const n of [...Object.keys(TOGGLES), "buttons"]) P.clearUserPref(`zenith.bar.${n}`);
    if (P.getStringPref("zenith.bar.title", "") === "off") P.clearUserPref("zenith.bar.title");
  },

  // A hiding bar on the sidebar's side turns its hover off there: said when
  // it happens (the bar set to hide, or the sidebar set to hover beside it).
  tellSidebar() {
    const P = Services.prefs, side = root.getAttribute("zen-right-side") === "true" ? "right" : "left";
    if ((P.getStringPref("zenith.sidebar", "") || "shown") !== "hover" || !this.on(side) || P.getStringPref(`zenith.bar.display-${side}`, "") !== "hide") return;
    if (Services.wm.getMostRecentWindow("navigator:browser") !== window) return;
    notice({
      title: "The sidebar won't open on hover here",
      body: `While the ${side} bar hides on the sidebar's side, reaching that edge brings the bar, not the sidebar. Ctrl+Alt+S still opens the sidebar.`,
      actions: [{ label: "Keep the bar on screen", run: () => P.clearUserPref(`zenith.bar.display-${side}`) }],
    });
  },

  init() {
    this.migrate();
    // Settings as everything reads them (plus/pages/looks.mjs), brought up
    // to date before a bar is drawn.
    this.ready = this.page("looks.mjs").then(u => import(u)).then(L => {
      window.ZenithSettings = L; // (window.ZenithLooks is the rice picker)
      L.migrate();
    }).catch(e => console.error("[Zenith] settings", e));
    // (An observer sees a setting's whole branch: zenith.bar.top's covers
    // that bar's own look, which bar.mjs changes in place.)
    const apply = (s, t, pref) => {
      if (/^zenith\.bar\.(top|bottom|left|right)\.(?!modules$|icons$)/.test(pref)) return;
      this.apply();
    };
    for (const p of this.REBUILD) Services.prefs.addObserver(p, apply);
    const tell = (s, t, pref) => (pref === "zenith.sidebar" || Services.prefs.getStringPref(pref, "") === "hide") && this.tellSidebar();
    const told = ["zenith.sidebar", ...this.EDGES.map(e => `zenith.bar.display-${e}`)];
    for (const p of told) Services.prefs.addObserver(p, tell);
    onUnload(() => {
      for (const p of this.REBUILD) Services.prefs.removeObserver(p, apply);
      for (const p of told) Services.prefs.removeObserver(p, tell);
      this.bar?.stop();
    });
    window.ZenithBar = this; // the settings page's editor, tools/checks
    this.apply();
  },

  async url() {
    return this.page("bar.mjs");
  },

  // A file of plus/pages (beside the scripts, or where Sine's install has it).
  async page(file) {
    for (const d of ["../pages/", "zenith-pages/"]) {
      const url = new URL(`${d}${file}`, import.meta.url).href;
      if (await fetch(url).then(r => r.ok, () => false)) return url;
    }
    throw new Error(`plus/pages/${file} isn't there`);
  },

  apply() {
    const on = this.EDGES.some(e => this.on(e));
    this.ready = (this.ready ?? Promise.resolve()).then(async () => {
      this.bar?.stop();
      this.bar = null;
      if (!on || window.zenithFloatFrom || root.hasAttribute("popup-window")) return;
      this.bar = (await import(await this.url())).start({ Bridge, on: e => this.on(e), lists: e => this.lists(e) });
      ShellModes.pill();
    }).catch(e => console.error("[Zenith] bar", e));
    return this.ready;
  },
};

/* --- Palettes: one palette for the whole browser ------------------------------------
   Settings › Bars › Palette: Catppuccin, Tokyo Night, Gruvbox, Nord, Rosé
   Pine, Everforest, Kanagawa, Dracula. A palette colours the bar, Zenith's
   accent and every space (Zen's own colours, as Palette sync does: the
   accent as the space's main colour, the palette's base around it), so a
   rice is one palette everywhere. The spaces' own colours are kept the
   first time and come back with "Your own colours". */
const PALETTES = {
  "catppuccin-mocha": { base: "#1e1e2e", mantle: "#181825", surface: "#313244", overlay: "#6c7086", text: "#cdd6f4", accent: "#cba6f7", second: "#89b4fa", red: "#f38ba8", green: "#a6e3a1", yellow: "#f9e2af" },
  "catppuccin-macchiato": { base: "#24273a", mantle: "#1e2030", surface: "#363a4f", overlay: "#6e738d", text: "#cad3f5", accent: "#c6a0f6", second: "#8aadf4", red: "#ed8796", green: "#a6da95", yellow: "#eed49f" },
  "catppuccin-frappe": { base: "#303446", mantle: "#292c3c", surface: "#414559", overlay: "#737994", text: "#c6d0f5", accent: "#ca9ee6", second: "#8caaee", red: "#e78284", green: "#a6d189", yellow: "#e5c890" },
  "catppuccin-latte": { light: true, base: "#eff1f5", mantle: "#e6e9ef", surface: "#ccd0da", overlay: "#9ca0b0", text: "#4c4f69", accent: "#8839ef", second: "#1e66f5", red: "#d20f39", green: "#40a02b", yellow: "#df8e1d" },
  "tokyo-night": { base: "#1a1b26", mantle: "#16161e", surface: "#292e42", overlay: "#565f89", text: "#c0caf5", accent: "#7aa2f7", second: "#bb9af7", red: "#f7768e", green: "#9ece6a", yellow: "#e0af68" },
  "gruvbox-dark": { base: "#282828", mantle: "#1d2021", surface: "#3c3836", overlay: "#928374", text: "#ebdbb2", accent: "#fe8019", second: "#fabd2f", red: "#fb4934", green: "#b8bb26", yellow: "#fabd2f" },
  "gruvbox-light": { light: true, base: "#fbf1c7", mantle: "#f2e5bc", surface: "#ebdbb2", overlay: "#928374", text: "#3c3836", accent: "#af3a03", second: "#b57614", red: "#9d0006", green: "#79740e", yellow: "#b57614" },
  nord: { base: "#2e3440", mantle: "#272c36", surface: "#3b4252", overlay: "#4c566a", text: "#eceff4", accent: "#88c0d0", second: "#81a1c1", red: "#bf616a", green: "#a3be8c", yellow: "#ebcb8b" },
  "rose-pine": { base: "#191724", mantle: "#16141f", surface: "#26233a", overlay: "#6e6a86", text: "#e0def4", accent: "#c4a7e7", second: "#ebbcba", red: "#eb6f92", green: "#9ccfd8", yellow: "#f6c177" },
  "rose-pine-dawn": { light: true, base: "#faf4ed", mantle: "#f2e9e1", surface: "#f2e9e1", overlay: "#9893a5", text: "#575279", accent: "#907aa9", second: "#d7827e", red: "#b4637a", green: "#56949f", yellow: "#ea9d34" },
  everforest: { base: "#2d353b", mantle: "#232a2e", surface: "#3d484d", overlay: "#859289", text: "#d3c6aa", accent: "#a7c080", second: "#83c092", red: "#e67e80", green: "#a7c080", yellow: "#dbbc7f" },
  kanagawa: { base: "#1f1f28", mantle: "#16161d", surface: "#2a2a37", overlay: "#727169", text: "#dcd7ba", accent: "#7e9cd8", second: "#957fb8", red: "#ff5d62", green: "#98bb6c", yellow: "#e6c384" },
  dracula: { base: "#282a36", mantle: "#21222c", surface: "#44475a", overlay: "#6272a4", text: "#f8f8f2", accent: "#bd93f9", second: "#ff79c6", red: "#ff5555", green: "#50fa7b", yellow: "#f1fa8c" },
};

window.ZenithPaletteColours = PALETTES; // the rice picker's swatches

const Palettes = {
  PREF: "zenith.palette",
  SAVED: "zenith.internal.palette.own-spaces", // { uuid: theme } as they were before a palette
  DONE: "zenith.internal.palette.spaces",      // the palette (and its colours) the spaces have
  COMPUTED: "zenith.internal.palette.computed", // { name, pal }: the last palette made from a wallpaper or a file
  // Palettes made on the fly, as a rice's are: your wallpaper's (as
  // wallbash or matugen), or pywal's or wallust's colours file.
  SOURCES: { wallpaper: "your wallpaper", pywal: "pywal", wallust: "wallust" },

  init() {
    window.ZenithPalettes = this; // the settings page's swatches, tools/checks
    this.migrate();
    const apply = () => this.apply();
    for (const p of [this.PREF, "zenith.plus.palette-spaces"]) Services.prefs.addObserver(p, apply);
    // A new wallpaper; the file pywal or wallust writes, looked at every
    // few seconds while the window is in front (a changed date: read again).
    const drawn = () => this.name() === "wallpaper" && this.apply(true);
    window.addEventListener("ZenithWallpaperDrawn", drawn);
    const look = async () => {
      const name = this.name();
      if (!["pywal", "wallust"].includes(name) || document.hidden || !document.hasFocus()) return;
      const path = await PaletteSync.file(name);
      const stamp = path ? (await IOUtils.stat(path).catch(() => null))?.lastModified : null;
      if (stamp && stamp !== this.stamp) {
        this.stamp = stamp;
        this.apply(true);
      }
    };
    const timer = setInterval(look, 5000);
    onUnload(() => {
      for (const p of [this.PREF, "zenith.plus.palette-spaces"]) Services.prefs.removeObserver(p, apply);
      window.removeEventListener("ZenithWallpaperDrawn", drawn);
      clearInterval(timer);
    });
    this.apply();
  },

  // 0.15's Palette sync is a palette now.
  migrate() {
    const P = Services.prefs, OLD = "zenith.plus.palette-sync";
    if (!P.prefHasUserValue(OLD)) return;
    const v = P.getStringPref(OLD, "");
    if (v in this.SOURCES && !P.getStringPref(this.PREF, "")) P.setStringPref(this.PREF, v);
    P.clearUserPref(OLD);
  },

  name() {
    const v = Services.prefs.getStringPref(this.PREF, "");
    return v in PALETTES || v in this.SOURCES ? v : "";
  },

  rgb(hex) {
    return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  },

  hex(rgb) {
    return `#${rgb.map(v => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
  },

  mix(x, y, t) {
    const a = this.rgb(x), b = this.rgb(y);
    return this.hex(a.map((v, i) => v * (1 - t) + b[i] * t));
  },

  luminance(hex) {
    const lin = v => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const [r, g, b] = this.rgb(hex).map(lin);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  },

  // A palette's colours (the settings page's swatches): named ones as they
  // are, made ones as they were last made.
  colours(name) {
    if (PALETTES[name]) return PALETTES[name];
    try {
      const c = JSON.parse(Services.prefs.getStringPref(this.COMPUTED, "") || "null");
      return c?.name === name ? c.pal : null;
    } catch {
      return null;
    }
  },

  // A palette's colours without choosing it (the rice picker's previews):
  // a named one; one made from your wallpaper or a colours file as it would
  // be now (null: nothing to make it from); your own, the space's colours.
  async peek(name) {
    if (PALETTES[name]) return PALETTES[name];
    try {
      if (name === "own") return this.own();
      if (name === "wallpaper") return Wallpaper.url ? await this.fromImage(await (await fetch(Wallpaper.url)).blob()) : null;
      const path = await PaletteSync.file(name);
      return path ? this.fromWal(JSON.parse(await IOUtils.readUTF8(path))) : null;
    } catch (e) {
      console.error("[Zenith] palette", e);
      return this.colours(name);
    }
  },

  // Your own colours: the space's (as it was before a palette, if one is
  // on), on Zen's light or dark.
  own() {
    const space = window.gZenWorkspaces?.getActiveWorkspace?.();
    let theme = space?.theme;
    try {
      theme = JSON.parse(Services.prefs.getStringPref(this.SAVED, "") || "{}")[space?.uuid] ?? theme;
    } catch {}
    const cols = (theme?.gradientColors ?? []).map(x => (Array.isArray(x?.c) ? this.hex(x.c.slice(0, 3)) : null)).filter(Boolean);
    const light = !window.matchMedia("(prefers-color-scheme: dark)").matches, base = light ? "#f4f4f5" : "#1c1c20";
    const accent = cols[0] ?? getComputedStyle(root).getPropertyValue("--zth-hue-workspace").trim() ?? "#8888aa", text = light ? "#26262b" : "#e6e6ea";
    return { light, base, mantle: this.mix(base, light ? "#ffffff" : "#000000", 0.25), surface: this.mix(base, text, 0.12),
             overlay: this.mix(base, text, 0.45), text, accent, second: cols[1] ?? accent, ...(cols[2] ? { yellow: cols[2] } : {}) };
  },

  // pywal's or wallust's colors.json: 0 the background, 7 (or the special
  // foreground) the text, 1–6 the accents (the most colourful first), 8 the muted.
  fromWal(j) {
    const c = i => (/^#[0-9a-f]{6}$/i.test(j.colors?.[`color${i}`] ?? "") ? j.colors[`color${i}`] : null);
    const bg = j.special?.background ?? c(0), fg = j.special?.foreground ?? c(7) ?? c(15);
    if (!bg || !fg) return null;
    const vivid = [1, 2, 3, 4, 5, 6].map(c).filter(Boolean).map(hex => {
      const [L, a, b] = ImageColours.lab(this.rgb(hex));
      return [Math.hypot(a, b), hex];
    }).sort((x, y) => y[0] - x[0]).map(([, hex]) => hex);
    const light = this.luminance(bg) > 0.4;
    return { light, base: bg, mantle: this.mix(bg, light ? "#ffffff" : "#000000", 0.25), surface: this.mix(bg, fg, 0.12),
             overlay: c(8) ?? this.mix(bg, fg, 0.45), text: fg, accent: vivid[0] ?? c(4) ?? fg, second: vivid[1] ?? c(5) ?? fg,
             red: c(1) ?? "#e06c75", green: c(2) ?? "#98c379", yellow: c(3) ?? "#e5c07b" };
  },

  // A palette from a picture, as wallbash and matugen do: dark or light by
  // the picture, the base a quiet tint of its main colour, the accents its
  // most striking colours.
  async fromImage(blob) {
    const bitmap = await createImageBitmap(blob);
    try {
      const hues = ImageColours.palette(bitmap);
      const c = document.createElementNS(HTML_NS, "canvas");
      c.width = c.height = 16;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0, 16, 16);
      const d = ctx.getImageData(0, 0, 16, 16).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += ImageColours.lab([d[i], d[i + 1], d[i + 2]])[0];
      const dark = sum / (d.length / 4) < 0.62;
      const h0 = hues[0] ?? { h: 260, C: 0.05 }, h1 = hues[1] ?? { h: (h0.h + 40) % 360, C: h0.C };
      const at = (L, C, h) => this.hex(ImageColours.rgb(L, C, h));
      const tint = Math.min(0.035, h0.C * 0.35), pop = h => Math.max(0.08, Math.min(0.17, h.C * 1.2));
      const A = dark ? 0.76 : 0.52;
      return {
        light: !dark,
        base: at(dark ? 0.21 : 0.96, tint, h0.h), mantle: at(dark ? 0.17 : 0.92, tint, h0.h),
        surface: at(dark ? 0.29 : 0.88, tint, h0.h), overlay: at(dark ? 0.56 : 0.6, tint, h0.h),
        text: at(dark ? 0.93 : 0.26, 0.012, h0.h),
        accent: at(A, pop(h0), h0.h), second: at(A, pop(h1), h1.h),
        red: at(A, 0.14, 25), green: at(A, 0.13, 145), yellow: at(dark ? 0.84 : 0.62, 0.13, 90),
      };
    } finally {
      bitmap.close();
    }
  },

  // Make a palette from a wallpaper or a file (kept for the swatches, and
  // for a start before the source is read again).
  async make(name) {
    try {
      let pal = null;
      if (name === "wallpaper") {
        if (Wallpaper.url) pal = await this.fromImage(await (await fetch(Wallpaper.url)).blob());
      } else {
        const path = await PaletteSync.file(name);
        if (path) pal = this.fromWal(JSON.parse(await IOUtils.readUTF8(path)));
      }
      if (pal) Services.prefs.setStringPref(this.COMPUTED, JSON.stringify({ name, pal }));
      else hint(name === "wallpaper" ? "No wallpaper to take colours from (Window material: Wallpaper)" : `No ${name} colours file found`);
      return pal ?? this.colours(name);
    } catch (e) {
      console.error("[Zenith] palette", e);
      return this.colours(name);
    }
  },

  async apply(again = false) {
    const name = this.name();
    const pal = PALETTES[name] ?? (name ? (again ? await this.make(name) : (this.colours(name) ?? (await this.make(name)))) : null);
    if (name !== this.name()) return; // (changed meanwhile)
    // The bar and Zenith's accent: properties on the window (plus/chrome.css).
    for (const k of ["base", "mantle", "surface", "overlay", "text", "accent", "second", "red", "green", "yellow"]) {
      if (pal) root.style.setProperty(`--zth-pal-${k}`, pal[k]);
      else root.style.removeProperty(`--zth-pal-${k}`);
    }
    if (pal) root.setAttribute("zenith-palette", pal.light ? "light" : "dark");
    else root.removeAttribute("zenith-palette");
    // The whole window light or dark as the palette is (Zen's own Window
    // scheme, given back with no palette), so Zen's colours, its text and
    // the bar's background agree with the palette's.
    Bridge.apply("palette-scheme", {
      "zen.view.window.scheme": pal ? (pal.light ? 1 : 0) : null,
      "browser.theme.toolbar-theme": pal ? (pal.light ? 1 : 0) : null,
    });
    // The spaces are shared: the window in front changes them, once per palette (and its colours).
    if (Services.wm.getMostRecentWindow("navigator:browser") !== window) return;
    const all = Services.prefs.getStringPref("zenith.plus.palette-spaces", "") !== "current";
    const sig = pal ? `${name}:${all ? "all" : "here"}:${[...JSON.stringify(pal)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7)}` : "";
    if (Services.prefs.getStringPref(this.DONE, "") === sig) return;
    try {
      if (pal) this.paint(pal, all);
      else this.giveBack();
      if (sig) Services.prefs.setStringPref(this.DONE, sig);
      else Services.prefs.clearUserPref(this.DONE);
    } catch (e) {
      console.error("[Zenith] palette", e);
    }
  },

  // Every space (or the one you're in): the palette's base, its accent as a
  // glow in one corner and as the space's main colour (Zen's accent).
  paint(pal, all = true) {
    const W = window.gZenWorkspaces, picker = window.gZenThemePicker;
    if (!W || !picker) return;
    const spaces = all ? (W.getWorkspaces?.() ?? []) : [W.getActiveWorkspace?.()].filter(Boolean);
    if (!Services.prefs.prefHasUserValue(this.SAVED)) {
      Services.prefs.setStringPref(this.SAVED, JSON.stringify(Object.fromEntries((W.getWorkspaces?.() ?? []).map(s => [s.uuid, s.theme ?? null]))));
    }
    const dot = (hex, primary, c = this.rgb(hex)) => {
      const [r, g, b] = c.map(v => v / 255);
      return { c, isCustom: false, isPrimary: primary, algorithm: "floating", type: "explicit-lightness",
               lightness: Math.round(((Math.max(r, g, b) + Math.min(r, g, b)) / 2) * 100) };
    };
    // (The glow is the accent mixed into the base, 40%: a narrow sidebar is
    // mostly that corner. Zen brightens its own accent from the hue; Zenith's
    // is the palette's exact one.)
    const base = this.rgb(pal.base), tint = this.rgb(pal.accent).map((v, i) => Math.round(v * 0.4 + base[i] * 0.6));
    const dots = [dot(pal.base, false), dot(null, true, tint), dot(pal.mantle, false)];
    for (const space of spaces) {
      const opacity = space.theme?.opacity ?? 0.5, texture = space.theme?.texture ?? 0;
      space.theme = picker.constructor.getTheme?.(structuredClone(dots), opacity, texture)
                    ?? { type: "gradient", gradientColors: structuredClone(dots), opacity, texture };
      W.saveWorkspace(space);
    }
    const active = W.getActiveWorkspace?.();
    if (active) picker.onWorkspaceChange(active);
  },

  giveBack() {
    const W = window.gZenWorkspaces, picker = window.gZenThemePicker;
    let saved = null;
    try {
      saved = JSON.parse(Services.prefs.getStringPref(this.SAVED, "null"));
    } catch {}
    if (!saved || !W || !picker) return;
    for (const space of W.getWorkspaces?.() ?? []) {
      if (!(space.uuid in saved)) continue;
      space.theme = saved[space.uuid] ?? undefined;
      W.saveWorkspace(space);
    }
    Services.prefs.clearUserPref(this.SAVED);
    const active = W.getActiveWorkspace?.();
    if (active) picker.onWorkspaceChange(active);
  },
};

/* --- Bookmarks bar: its own strip ------------------------------------------
   Zen puts the bookmarks bar in the strip above the page that also holds
   the window buttons, and Zenith floats that strip in the top-right corner:
   so the bookmarks only showed beside the window buttons, on a corner hover.
   With the bar on (Ctrl+Shift+B), Zenith can give it its own place:
     zen     where Zen puts it, beside the window buttons (default)
     above   a slim strip across the top of the page, always there
     hover   the same strip over the top of the page, shown when the pointer
             reaches the page's top edge (or a bookmark folder is open)
   The bar itself is moved (it's the same toolbar, so customising it still
   works) and put back for "Zen's own". Firefox's "Import bookmarks…"
   button on it is hidden unless "Import bookmarks button" says Shown. */
const BookmarksBar = {
  PREF: "zenith.plus.bookmarks-bar",
  IMPORT: "zenith.plus.bookmarks-import",

  init() {
    this.bar = document.getElementById("PersonalToolbar");
    if (!this.bar) return;
    this.home = this.bar.parentNode;
    this.homeNext = this.bar.nextSibling;
    const apply = () => this.apply();
    for (const p of [this.PREF, this.IMPORT]) Services.prefs.addObserver(p, apply);
    onUnload(() => {
      for (const p of [this.PREF, this.IMPORT]) Services.prefs.removeObserver(p, apply);
    });
    apply();
  },

  apply() {
    root.toggleAttribute("zenith-import-button", Services.prefs.getStringPref(this.IMPORT, "") === "shown");
    const mode = Services.prefs.getStringPref(this.PREF, "") || "zen";
    const content = document.getElementById("zen-appcontent-wrapper");
    const page = document.getElementById("zen-tabbox-wrapper");
    if (mode === "zen" || !content || !page || page.parentNode !== content) {
      root.removeAttribute("zenith-bookmarks");
      if (this.bar.parentNode !== this.home) this.home.insertBefore(this.bar, this.homeNext?.parentNode === this.home ? this.homeNext : null);
      return;
    }
    // Above the page: just before it. Over the page: inside it, at its top.
    if (mode === "hover") {
      if (this.bar.parentNode !== page) page.prepend(this.bar);
    } else if (this.bar.nextSibling !== page) {
      content.insertBefore(this.bar, page);
    }
    root.setAttribute("zenith-bookmarks", mode);
  },
};

/* --- Colours from an image ---------------------------------------------------
   Pick a picture (or use your wallpaper): Zenith finds its colours and gives
   them to the current space, as Zen's own theme picker would. The space's
   earlier colours are kept for "undo" (":colours undo" in the switcher), and
   Zen's theme picker can change them as usual.
   How the colours are found, much as wallust and pywal find a terminal's:
   the picture is shrunk to 64×64 and its pixels grouped by k-means in OKLab
   (where distances match what the eye sees); shades of one hue are gathered
   together, and each hue is scored by how much of the picture it covers and
   how vivid its most colourful pixels are. One, two or three hues come out:
   another only when it's clearly a different hue and covers enough of the
   picture to matter (a grey picture gives one grey). Then each is made into
   a colour Zen shows well: vivid enough to read as that hue, all at one
   lightness, chosen so Zen keeps your light or dark text. */
const ImageColours = {
  init() {
    const commandset = document.createXULElement("commandset");
    for (const [id, fn] of [["zenith-colours-image", () => this.pickFile()],
                            ["zenith-colours-wallpaper", () => this.fromWallpaper()],
                            ["zenith-colours-undo", () => this.undo()]]) {
      const command = document.createXULElement("command");
      command.id = id;
      command.addEventListener("command", fn);
      commandset.append(command);
    }
    root.append(commandset);
    window.ZenithColours = this; // the switcher's :colours, and tools/checks
  },

  pickFile() {
    const fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
    fp.init(window.browsingContext, "Colours from an image", Ci.nsIFilePicker.modeOpen);
    fp.appendFilters(Ci.nsIFilePicker.filterImages);
    fp.open(result => {
      if (result === Ci.nsIFilePicker.returnOK && fp.file) this.fromFile(fp.file.path);
    });
  },

  async fromFile(path) {
    try {
      const bitmap = await createImageBitmap(new Blob([await IOUtils.read(path)]));
      return this.apply(bitmap, PathUtils.filename(path));
    } catch (e) {
      console.error("[Zenith] colours from an image", e);
      hint("That file isn't a picture Zen can read");
      return null;
    }
  },

  async fromWallpaper() {
    if (!Wallpaper.url) {
      hint("No wallpaper to read: Window material isn't Wallpaper");
      return null;
    }
    const bitmap = await createImageBitmap(await (await fetch(Wallpaper.url)).blob());
    return this.apply(bitmap, "your wallpaper");
  },

  // sRGB (0–255) to OKLab and back (Björn Ottosson's matrices).
  lab([r, g, b]) {
    const lin = v => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const [R, G, B] = [lin(r), lin(g), lin(b)];
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  },

  // OKLCH to sRGB, with the chroma eased down until it fits.
  rgb(L, C, h) {
    const toRgb = C => {
      const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180);
      const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
      const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
      const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
      return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
              -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
              -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    };
    let lin = toRgb(C);
    while (C > 0 && lin.some(v => v < -0.0005 || v > 1.0005)) lin = toRgb((C = Math.max(0, C - 0.004)));
    const enc = v => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
    return lin.map(enc);
  },

  // The picture's hues, most striking first: [{L, C, h, share, score}].
  palette(bitmap) {
    const N = 64;
    const canvas = document.createElementNS(HTML_NS, "canvas");
    canvas.width = canvas.height = N;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, N, N);
    const data = ctx.getImageData(0, 0, N, N).data;
    const px = [];
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128) px.push(this.lab([data[i], data[i + 1], data[i + 2]]));
    if (!px.length) return [];
    // k-means, started from the pixels farthest apart (so a small patch of
    // a clearly different colour gets its own group).
    const K = 8;
    const d2 = (p, c) => (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
    const near = px.map(() => Infinity);
    let centres = [[...px[Math.floor(px.length / 2)]]];
    while (centres.length < K) {
      const c = centres.at(-1);
      let far = 0;
      px.forEach((p, i) => {
        near[i] = Math.min(near[i], d2(p, c));
        if (near[i] > near[far]) far = i;
      });
      if (!near[far]) break; // fewer colours than groups
      centres.push([...px[far]]);
    }
    const owner = new Int32Array(px.length);
    let groups;
    for (let round = 0; round < 12; round++) {
      groups = centres.map(() => []);
      px.forEach((p, i) => {
        let best = 0, dist = Infinity;
        centres.forEach((c, k) => {
          const d = d2(p, c);
          if (d < dist) [best, dist] = [k, d];
        });
        owner[i] = best;
        groups[best].push(p);
      });
      centres = groups.map((g, k) => (g.length ? [0, 1, 2].map(j => g.reduce((n, p) => n + p[j], 0) / g.length) : centres[k]));
    }
    // Each group by its vivid side (the more colourful 40% of its pixels):
    // an average of a whole group is always duller than what you see.
    const found = groups.filter(g => g.length).map(g => {
      const top = g.map(p => [Math.hypot(p[1], p[2]), p]).sort((x, y) => y[0] - x[0])
        .slice(0, Math.max(1, Math.ceil(g.length * 0.4))).map(([, p]) => p);
      const [L, a, b] = [0, 1, 2].map(j => top.reduce((n, p) => n + p[j], 0) / top.length);
      return { L, C: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360, share: g.length / px.length };
    });
    const gap = (x, y) => Math.min(Math.abs(x - y), 360 - Math.abs(x - y));
    // Shades of one hue count together; the most vivid speaks for them.
    const hues = [];
    for (const f of found.filter(f => f.C >= 0.03).sort((x, y) => y.share * y.C - x.share * x.C)) {
      const same = hues.find(h => gap(h.h, f.h) < 24);
      if (!same) hues.push({ ...f });
      else {
        same.share += f.share;
        if (f.C > same.C) Object.assign(same, { L: f.L, C: f.C, h: f.h });
      }
    }
    if (!hues.length) {
      // A grey picture: one grey, as light as most of it.
      const most = found.sort((x, y) => y.share - x.share)[0];
      this.lastHues = [];
      return [{ L: most.L, C: 0, h: 0, share: 1, score: 1 }];
    }
    for (const h of hues) h.score = Math.sqrt(h.share) * (0.2 + h.C / 0.1);
    hues.sort((x, y) => y.score - x.score);
    this.lastHues = hues; // for tools/checks
    const chosen = [hues[0]];
    for (const h of hues.slice(1)) {
      if (chosen.length === 3) break;
      const enough = 0.2 * chosen[0].score;
      if (h.score >= enough && chosen.every(c => gap(c.h, h.h) >= 30)) chosen.push(h);
    }
    return chosen;
  },

  // The hues as colours for Zen: chroma lifted a quarter (0.07–0.2, so even
  // a muted picture gives a clear tint), all at one lightness, as Zen's own
  // picker does. Zen chooses light or dark text from the main colour, so the
  // lightness moves until it keeps yours.
  colours(hues) {
    const picker = window.gZenThemePicker;
    const dark = picker?.isDarkMode ?? true;
    const make = L => hues.map(f => this.rgb(L, f.C ? Math.min(0.2, Math.max(0.07, f.C * 1.25)) : 0, f.h));
    let L = dark ? 0.56 : 0.78, rgb = make(L);
    for (let i = 0; i < 12 && picker?.shouldBeDarkMode && picker.shouldBeDarkMode(rgb[0]) !== dark; i++) rgb = make((L += dark ? -0.03 : 0.03));
    return rgb;
  },

  // This space's colours from a picture (or, from palette sync, every
  // space's, or this one's: `spaces`).
  apply(bitmap, from, spaces = null) {
    const hues = this.palette(bitmap);
    bitmap.close?.();
    const W = window.gZenWorkspaces, picker = window.gZenThemePicker;
    const active = W?.getActiveWorkspace?.();
    spaces ??= active ? [active] : [];
    if (!hues.length || !spaces.length || !picker) {
      hint("Couldn't find colours there");
      return null;
    }
    const colours = this.colours(hues);
    this.previous = spaces.map(s => ({ uuid: s.uuid, theme: structuredClone(s.theme) }));
    const [r, g, b] = colours[0].map(v => v / 255);
    const lightness = Math.round(((Math.max(r, g, b) + Math.min(r, g, b)) / 2) * 100);
    const dots = colours.map((c, i) => ({ c, isCustom: false, isPrimary: i === 0, algorithm: "floating", lightness, type: "explicit-lightness" }));
    for (const space of spaces) {
      const opacity = space.theme?.opacity ?? 0.5, texture = space.theme?.texture ?? 0;
      space.theme = picker.constructor.getTheme?.(structuredClone(dots), opacity, texture) ?? { type: "gradient", gradientColors: structuredClone(dots), opacity, texture };
      W.saveWorkspace(space);
    }
    if (active) picker.onWorkspaceChange(active);
    hint(`${spaces.length > 1 ? "Spaces' colours" : "Space colours"} from ${from}: ${colours.length === 1 ? "one colour" : `${colours.length} colours`}`);
    return colours;
  },

  // (previous: one space, or every space after a palette sync.)
  undo() {
    const W = window.gZenWorkspaces;
    const prev = [this.previous ?? []].flat().map(p => [W?.getWorkspaceFromId(p.uuid), p.theme]).filter(([s]) => s);
    if (!prev.length) return hint("Nothing to undo");
    for (const [space, theme] of prev) {
      space.theme = theme;
      W.saveWorkspace(space);
      if (W.activeWorkspace === space.uuid) gZenThemePicker.onWorkspaceChange(space);
    }
    this.previous = null;
    hint(prev.length > 1 ? "Every space's colours put back" : "Space colours put back");
  },
};

/* --- Palette sync: the spaces follow pywal or wallust ------------------------
   pywal (and winwal on Windows) writes the colours it takes from your
   wallpaper to ~/.cache/wal/colors.json; wallust can write the same file
   (a template, to ~/.cache/wallust/colors.json). With Palette sync on, every
   space takes that palette's most striking colours (one, two or three, as
   with colours from an image) the moment the file changes, and once at
   start if it changed while Zen was closed. :colours undo puts the spaces
   back as they were. */
const PaletteSync = {
  PREF: "zenith.plus.palette-sync",
  DONE: "zenith.internal.palette.applied",
  FILES: { pywal: [".cache/wal/colors.json"], wallust: [".cache/wallust/colors.json", ".config/wallust/colors.json"] },

  init() {
    let timer = null;
    const check = () => {
      const on = !["", "off"].includes(Services.prefs.getStringPref(this.PREF, ""));
      if (on && !timer) timer = setInterval(() => document.hidden || this.check(), 5000);
      if (!on && timer) timer = clearInterval(timer);
      if (on) this.check();
    };
    Services.prefs.addObserver(this.PREF, check);
    window.addEventListener("focus", check);
    onUnload(() => {
      Services.prefs.removeObserver(this.PREF, check);
      window.removeEventListener("focus", check);
      clearInterval(timer);
    });
    window.ZenithPalette = this; // for tools/checks
    check();
  },

  async file(kind) {
    // (zenith.internal.palette.home: another home folder, for tools/checks.)
    const home = Services.prefs.getStringPref("zenith.internal.palette.home", "") || Services.dirsvc.get("Home", Ci.nsIFile).path;
    for (const rel of this.FILES[kind] ?? []) {
      const path = PathUtils.join(home, ...rel.split("/"));
      if (await IOUtils.exists(path)) return path;
    }
    return null;
  },

  async check() {
    const kind = Services.prefs.getStringPref(this.PREF, "");
    if (!kind || kind === "off" || this.busy) return;
    // Only the window in front changes the spaces (they're shared).
    if (Services.wm.getMostRecentWindow("navigator:browser") !== window) return;
    this.busy = true;
    try {
      // Your wallpaper (the one Zenith draws: Window material › Wallpaper):
      // when it changes, the spaces take its colours.
      if (kind === "wallpaper") {
        if (!Wallpaper.url || !Wallpaper.sig) return;
        const sig = `wallpaper:${Wallpaper.sig}`;
        if (sig === Services.prefs.getStringPref(this.DONE, "")) return;
        const W = window.gZenWorkspaces;
        const all = Services.prefs.getStringPref("zenith.plus.palette-spaces", "") !== "current";
        const spaces = all ? (W?.getWorkspaces?.() ?? []) : [W?.getActiveWorkspace?.()].filter(Boolean);
        const bitmap = await createImageBitmap(await (await fetch(Wallpaper.url)).blob());
        if (ImageColours.apply(bitmap, "your wallpaper", spaces)) Services.prefs.setStringPref(this.DONE, sig);
        return;
      }
      const path = await this.file(kind);
      if (!path) return;
      const text = await IOUtils.readUTF8(path);
      if (text === this.last) return;
      this.last = text;
      const sig = `${kind}:${text.length}:${[...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)}`;
      if (sig === Services.prefs.getStringPref(this.DONE, "")) return;
      if (this.apply(JSON.parse(text))) Services.prefs.setStringPref(this.DONE, sig);
    } catch (e) {
      console.error("[Zenith] palette sync", e);
    } finally {
      this.busy = false;
    }
  },

  // pywal's colors.json: colours 1–6 are the palette's accents (0 and 7
  // are its background and text, 8–15 brighter copies).
  hues(json) {
    const C = ImageColours;
    const gap = (x, y) => Math.min(Math.abs(x - y), 360 - Math.abs(x - y));
    const all = [1, 2, 3, 4, 5, 6].map(i => json.colors?.[`color${i}`]).filter(v => /^#[0-9a-f]{6}$/i.test(v ?? "")).map(hex => {
      const [L, a, b] = C.lab([1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
      return { L, C: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
    });
    const hues = all.filter(f => f.C >= 0.03).sort((x, y) => y.C - x.C);
    if (!hues.length) return all.length ? [{ ...all[0], C: 0 }] : [];
    const chosen = [hues[0]];
    for (const h of hues.slice(1)) {
      if (chosen.length === 3) break;
      if (h.C >= 0.4 * chosen[0].C && chosen.every(c => gap(c.h, h.h) >= 30)) chosen.push(h);
    }
    return chosen;
  },

  apply(json) {
    const W = window.gZenWorkspaces, picker = window.gZenThemePicker;
    const hues = this.hues(json);
    if (!hues.length || !W || !picker) return false;
    const colours = ImageColours.colours(hues);
    const [r, g, b] = colours[0].map(v => v / 255);
    const lightness = Math.round(((Math.max(r, g, b) + Math.min(r, g, b)) / 2) * 100);
    const dots = colours.map((c, i) => ({ c, isCustom: false, isPrimary: i === 0, algorithm: "floating", lightness, type: "explicit-lightness" }));
    // Every space, or only the one you're in (Palette sync colours).
    const all = Services.prefs.getStringPref("zenith.plus.palette-spaces", "") !== "current";
    const spaces = all ? (W.getWorkspaces?.() ?? []) : [W.getActiveWorkspace?.()].filter(Boolean);
    ImageColours.previous = spaces.map(s => ({ uuid: s.uuid, theme: structuredClone(s.theme) }));
    for (const space of spaces) {
      const opacity = space.theme?.opacity ?? 0.5, texture = space.theme?.texture ?? 0;
      space.theme = picker.constructor.getTheme?.(structuredClone(dots), opacity, texture) ?? { type: "gradient", gradientColors: structuredClone(dots), opacity, texture };
      W.saveWorkspace(space);
    }
    const active = W.getActiveWorkspace?.();
    if (active) picker.onWorkspaceChange(active);
    hint(`${all ? "Spaces follow" : "This space follows"} your palette: ${colours.length === 1 ? "one colour" : `${colours.length} colours`}`);
    return true;
  },
};

/* --- Extensions per space ----------------------------------------------------
   Right-click an extension (its button, or its line in the extensions
   panel) for two lists of spaces, each with a tick per space and "Every
   space":
     - Pinned in spaces: where its button is pinned. Unticking it from the
       last space unpins it, as Firefox's "Pin to Toolbar" does (it's then
       in the extensions panel, in every space); ticking a space for one in
       the panel pins it there.
     - Runs in spaces: where the extension runs at all. In the other spaces
       Zenith turns it off, and on again as you come back (as if you
       switched it off and on in Add-ons). For two of a kind, say a work
       and a personal password manager, each in its own spaces. Firefox
       runs extensions for the whole browser (no container or space of
       their own, and Zen's profiles can't follow a space), so this is the
       closest there is. An extension starts afresh each time it comes back
       (a password manager asks to be unlocked again), its open pages in
       other spaces lose it while it's off, and with windows on different
       spaces the window you're in decides. Only what Zenith turned off is
       turned back on: an extension you switched off yourself stays off.
       While any extension has spaces, Firefox Sync is asked not to copy
       this on and off to your other devices.
   The extensions panel lists the buttons pinned only in other spaces (Pin
   here) and the extensions resting in this space (Run here too).
   Kept in zenith.internal.extension-spaces ({button id: [space ids]}),
   zenith.internal.extension-runs ({extension id: [space ids]}) and
   zenith.internal.extension-resting (the extensions Zenith turned off). */
const SpaceExtensions = {
  PREF: "zenith.internal.extension-spaces",
  RUNS: "zenith.internal.extension-runs",
  RESTING: "zenith.internal.extension-resting",

  read(pref, fallback) {
    try {
      return JSON.parse(Services.prefs.getStringPref(pref, "")) ?? fallback;
    } catch {
      return fallback;
    }
  },

  get map() {
    const map = this.read(this.PREF, {});
    // (0.11.0 kept one space as a string.)
    for (const [id, v] of Object.entries(map)) if (typeof v === "string") map[id] = [v];
    return map;
  },

  save(map) {
    Services.prefs.setStringPref(this.PREF, JSON.stringify(map));
  },

  get runs() {
    return this.read(this.RUNS, {});
  },

  get resting() {
    return new Set(this.read(this.RESTING, []));
  },

  init() {
    for (const id of ["toolbar-context-menu", "unified-extensions-context-menu"]) this.addMenus(document.getElementById(id));
    const update = () => this.update();
    const runs = () => this.runSoon();
    Services.prefs.addObserver(this.PREF, update);
    Services.prefs.addObserver(this.RUNS, runs);
    const moved = { onWidgetAfterDOMChange: update };
    window.CustomizableUI?.addListener(moved);
    onUnload(() => window.CustomizableUI?.removeListener(moved));
    window.addEventListener("ZenWorkspacesUIUpdate", update);
    window.addEventListener("activate", runs);
    const marks = new MutationObserver(() => {
      update();
      runs();
    });
    window.gZenWorkspaces?.promiseInitialized?.then(() => {
      const strip = gZenWorkspaces.workspaceElement(gZenWorkspaces.activeWorkspace)?.parentElement;
      if (strip) marks.observe(strip, { subtree: true, attributeFilter: ["active"] });
      update();
      runs();
    });
    onUnload(() => {
      Services.prefs.removeObserver(this.PREF, update);
      Services.prefs.removeObserver(this.RUNS, runs);
      window.removeEventListener("ZenWorkspacesUIUpdate", update);
      window.removeEventListener("activate", runs);
      marks.disconnect();
    });
    document.getElementById("unified-extensions-view")?.addEventListener("ViewShowing", () => this.fillPanel());
    window.ZenithSpaceExtensions = this; // for tools/checks
  },

  spaces() {
    try {
      return gZenWorkspaces.getWorkspaces() ?? [];
    } catch {
      return [];
    }
  },

  spaceLabel: s => `${s.icon && !/^[a-z]+:/i.test(s.icon) ? `${s.icon}  ` : ""}${s.name}`,

  // The two lists, at the foot of a right-click menu.
  addMenus(menu) {
    if (!menu) return;
    const sep = document.createXULElement("menuseparator");
    const make = label => {
      const m = document.createXULElement("menu");
      m.setAttribute("label", label);
      m.append(document.createXULElement("menupopup"));
      return m;
    };
    const pinned = make("Pinned in spaces"), runs = make("Runs in spaces");
    sep.hidden = pinned.hidden = runs.hidden = true;
    menu.append(sep, pinned, runs);
    // (Extension copies, when they're on.)
    const copies = [];
    menu.addEventListener("popupshowing", e => {
      if (e.target !== menu) return;
      const item = menu.triggerNode?.closest?.(".unified-extensions-item, toolbaritem[data-extensionid], .webextension-browser-action");
      const node = item?.closest?.("toolbaritem") ?? item;
      const ext = node?.getAttribute?.("data-extensionid") || item?.getAttribute?.("data-extensionid") || item?.addon?.id || item?.extension?.id || "";
      const many = !!window.gZenWorkspaces?.workspaceEnabled && this.spaces().length > 1;
      const widget = node?.id && window.CustomizableUI?.getPlacementOfWidget?.(node.id) ? node.id : null;
      pinned.hidden = !(many && widget);
      runs.hidden = !(many && ext);
      sep.hidden = pinned.hidden && runs.hidden;
      if (!pinned.hidden) this.fillPinned(pinned.menupopup, widget);
      if (!runs.hidden) this.fillRuns(runs.menupopup, ext);
      for (const c of copies.splice(0)) c.remove();
      ExtensionCopies.items(ext).then(items => {
        for (const [label, run] of items) {
          const mi = document.createXULElement("menuitem");
          mi.setAttribute("label", label);
          mi.addEventListener("command", run);
          (copies.at(-1) ?? runs).after(mi);
          copies.push(mi);
        }
        if (items.length) sep.hidden = false;
      });
    });
  },

  // A list of ticks: "Every space", then each space. It stays open while
  // you tick, like Firefox's own lists of ticks.
  ticks(popup, every, isOn, onEvery, onSpace, refill) {
    const row = (label, checked, fn) => {
      const item = document.createXULElement("menuitem");
      item.setAttribute("label", label);
      item.setAttribute("type", "checkbox");
      item.setAttribute("closemenu", "none");
      item.toggleAttribute("checked", checked);
      item.addEventListener("command", () => Promise.resolve(fn()).then(refill));
      return item;
    };
    popup.replaceChildren(row("Every space", every, onEvery), document.createXULElement("menuseparator"),
                          ...this.spaces().map(s => row(this.spaceLabel(s), isOn(s.uuid), () => onSpace(s.uuid))));
  },

  /* Pinned in spaces */

  // Pinned to the toolbar (rather than in the extensions panel).
  onToolbar(id) {
    const area = window.CustomizableUI?.getPlacementOfWidget?.(id)?.area;
    return !!area && area !== window.CustomizableUI.AREA_ADDONS;
  },

  // (Firefox's own pinning finishes a moment later.)
  async pin(id, on) {
    if (this.onToolbar(id) === on) return;
    if (window.gUnifiedExtensions?.pinToToolbar) await gUnifiedExtensions.pinToToolbar(id, on);
    else CustomizableUI.addWidgetToArea(id, on ? CustomizableUI.AREA_NAVBAR : CustomizableUI.AREA_ADDONS, on ? undefined : 0);
  },

  fillPinned(popup, id) {
    const toolbar = this.onToolbar(id), list = this.map[id];
    this.ticks(popup, toolbar && !list, uuid => toolbar && (!list || list.includes(uuid)),
               () => {
                 this.set(id, null);
                 return this.pin(id, true);
               },
               uuid => this.flip(id, uuid),
               () => this.fillPinned(popup, id));
  },

  // Untick a space: the button leaves it (from the last one, it's unpinned);
  // tick one for a button in the panel and it's pinned there; every space
  // ticked is "Every space" again.
  async flip(id, uuid) {
    const all = this.spaces().map(s => s.uuid);
    if (!this.onToolbar(id)) {
      await this.pin(id, true);
      this.set(id, all.length > 1 ? [uuid] : null);
      return;
    }
    let list = this.map[id] ?? all;
    list = list.includes(uuid) ? list.filter(u => u !== uuid) : [...list, uuid];
    if (!list.length) {
      this.set(id, null);
      await this.pin(id, false);
      return;
    }
    this.set(id, all.every(u => list.includes(u)) ? null : list);
  },

  set(id, list) {
    const map = this.map;
    if (list) map[id] = list;
    else delete map[id];
    this.save(map);
  },

  /* Runs in spaces */

  fillRuns(popup, ext) {
    const list = this.runs[ext];
    this.ticks(popup, !list, uuid => !list || list.includes(uuid),
               () => this.setRuns(ext, null),
               uuid => {
                 const all = this.spaces().map(s => s.uuid);
                 let now = this.runs[ext] ?? all;
                 now = now.includes(uuid) ? now.filter(u => u !== uuid) : [...now, uuid];
                 // (Running nowhere is switching it off: that's in Add-ons.)
                 if (now.length) this.setRuns(ext, all.every(u => now.includes(u)) ? null : now);
               },
               () => this.fillRuns(popup, ext));
  },

  setRuns(ext, list) {
    const runs = this.runs;
    if (list) runs[ext] = list;
    else delete runs[ext];
    Services.prefs.setStringPref(this.RUNS, JSON.stringify(runs));
  },

  // After a switch settles; one change at a time.
  runSoon() {
    clearTimeout(this.runTimer);
    this.runTimer = setTimeout(() => {
      this.running = (this.running ?? Promise.resolve()).then(() => this.applyRuns()).catch(e => console.error("[Zenith] extensions per space", e));
    }, 250);
  },

  // Each extension with spaces: off where it doesn't run, on where it does.
  // The window you're in decides (its space).
  async applyRuns() {
    if (Services.wm.getMostRecentWindow("navigator:browser") !== window) return;
    const here = window.gZenWorkspaces?.activeWorkspace;
    const runs = this.runs, resting = this.resting;
    if (!here && !resting.size) return;
    // Sync leaves this on and off alone (before the first change).
    const sync = on => Bridge.apply("extension-runs", { "services.sync.addons.ignoreUserEnabledChanges": on ? true : null });
    if (Object.keys(runs).length) sync(true);
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    const on = [], off = [];
    for (const id of new Set([...Object.keys(runs), ...resting])) {
      const addon = await AddonManager.getAddonByID(id);
      if (!addon) {
        resting.delete(id);
        continue;
      }
      const wanted = !runs[id] || runs[id].includes(here);
      if (!wanted && !resting.has(id) && !addon.userDisabled) {
        await addon.disable();
        resting.add(id);
        off.push(addon.name);
      } else if (wanted && resting.has(id)) {
        if (addon.userDisabled) await addon.enable();
        resting.delete(id);
        on.push(addon.name);
      }
    }
    Services.prefs.setStringPref(this.RESTING, JSON.stringify([...resting]));
    if (!Object.keys(runs).length && !resting.size) sync(false);
    if (on.length || off.length) {
      hint([on.length ? `${on.join(", ")} on` : "", off.length ? `${off.join(", ")} resting here` : ""].filter(Boolean).join(" · "));
    }
  },

  /* The extensions panel */

  fillPanel() {
    const area = document.getElementById("unified-extensions-area");
    if (!area) return;
    let box = document.getElementById("zenith-other-space-extensions");
    if (!box) {
      box = document.createXULElement("vbox");
      box.id = "zenith-other-space-extensions";
      area.after(box);
    }
    const here = window.gZenWorkspaces?.activeWorkspace;
    const head = text => {
      const label = document.createXULElement("label");
      label.className = "zenith-ose-head";
      label.setAttribute("value", text);
      return label;
    };
    const row = (icon, text, action, run) => {
      const r = document.createXULElement("hbox");
      r.className = "zenith-ose-row";
      r.setAttribute("align", "center");
      const name = document.createXULElement("label");
      name.className = "zenith-ose-name";
      name.setAttribute("value", text);
      name.setAttribute("flex", "1");
      name.setAttribute("crop", "end");
      const b = document.createXULElement("toolbarbutton");
      b.className = "subviewbutton zenith-ose-pin";
      b.setAttribute("label", action);
      b.addEventListener("command", () => {
        run();
        setTimeout(() => this.fillPanel(), 400);
      });
      r.append(icon, name, b);
      return r;
    };
    const pinnedAway = [...document.querySelectorAll("[zenith-other-space]")].filter(n => n.id).map(node => {
      const button = node.querySelector("toolbarbutton") ?? node;
      const icon = document.createXULElement("image");
      icon.className = "zenith-ose-icon";
      for (const v of ["--webextension-toolbar-image", "--webextension-toolbar-image-2x", "--webextension-menupanel-image"]) {
        const value = button.style.getPropertyValue(v);
        if (value) icon.style.setProperty(v, value);
      }
      return row(icon, button.getAttribute("label") || button.getAttribute("tooltiptext") || node.id, "Pin here", () => here && this.flip(node.id, here));
    });
    box.replaceChildren(...(pinnedAway.length ? [head("Pinned in other spaces"), ...pinnedAway] : []));
    box.hidden = !pinnedAway.length;
    // Resting here (their buttons are gone while they're off).
    const resting = [...this.resting];
    if (!resting.length) return;
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    Promise.all(resting.map(id => AddonManager.getAddonByID(id))).then(addons => {
      const rows = addons.filter(Boolean).map(addon => {
        const icon = document.createXULElement("image");
        icon.className = "zenith-ose-icon";
        if (addon.iconURL) icon.style.listStyleImage = `url("${addon.iconURL}")`;
        return row(icon, addon.name, "Run here too", () => {
          const list = this.runs[addon.id];
          if (list && here && !list.includes(here)) this.setRuns(addon.id, [...list, here]);
        });
      });
      if (!rows.length) return;
      box.append(head("Resting in this space"), ...rows);
      box.hidden = false;
    });
  },

  // Hide the buttons that aren't pinned in this space (only what changed,
  // so nothing in the open sidebar is touched needlessly).
  update() {
    const map = this.map, here = window.gZenWorkspaces?.activeWorkspace;
    // Unpinned since (Firefox's "Pin to Toolbar"): its spaces are forgotten,
    // so pinning it again pins it everywhere.
    const CUI = window.CustomizableUI;
    const gone = Object.keys(map).filter(id => CUI && CUI.getPlacementOfWidget(id)?.area === CUI.AREA_ADDONS);
    if (gone.length) {
      for (const id of gone) delete map[id];
      this.save(map);
      return;
    }
    const away = new Set(Object.entries(map).filter(([, list]) => here && !list.includes(here)).map(([id]) => id));
    for (const node of document.querySelectorAll("[zenith-other-space]")) if (!away.has(node.id)) node.removeAttribute("zenith-other-space");
    for (const id of away) {
      const node = document.getElementById(id);
      if (node && !node.hasAttribute("zenith-other-space")) node.setAttribute("zenith-other-space", "true");
    }
  },
};

/* --- Extension copies (experimental; Sidebar and tabs › Extensions › Extension copies) -------
   A second copy of an extension, with an ID of its own, and so its own
   storage: sign into another account in it (a work and a personal password
   manager from the same maker), and give each its spaces with Runs in
   spaces. Right-click an extension › Copy for other spaces: its files are
   copied into your profile folder (zenith-extension-copies), its ID and
   name changed, and Zenith loads the copy as a temporary add-on at every
   start (so Firefox's signature check isn't involved, and nothing in
   about:config changes). The original then runs in the space you're in,
   the copy in the others.
   The catches, shown before a copy is made: a copy doesn't update itself
   (right-click it › Refresh from the original, offered when the original is
   newer), it loads a moment after Zen starts, an extension's desktop app may
   not talk to a copy, and Firefox lists it as temporary. Copies are kept in
   zenith.internal.extension-copies ([{ id, of }]). */
const ExtensionCopies = {
  PREF: "zenith.plus.extension-copies",
  LIST: "zenith.internal.extension-copies",

  get on() {
    return Services.prefs.getBoolPref(this.PREF, false);
  },

  get list() {
    try {
      return JSON.parse(Services.prefs.getStringPref(this.LIST, "[]"));
    } catch {
      return [];
    }
  },

  save(list) {
    Services.prefs.setStringPref(this.LIST, JSON.stringify(list));
  },

  dir(id) {
    return PathUtils.join(PathUtils.profileDir, "zenith-extension-copies", id.replace(/[^\w.@-]/g, "_"));
  },

  AM() {
    return ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager;
  },

  fileOf(path) {
    const f = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    f.initWithPath(path);
    return f;
  },

  // As Zen starts (once, in the first window): the copies load.
  async init() {
    window.ZenithExtensionCopies = this; // for tools/checks
    const Startup = sessionStartup();
    if (!this.on || !Startup || Startup.zenithCopiesLoaded) return;
    Startup.zenithCopiesLoaded = true;
    for (const c of this.list) {
      try {
        if (await this.AM().getAddonByID(c.id)) continue;
        if (await IOUtils.exists(this.dir(c.id))) await this.AM().installTemporaryAddon(this.fileOf(this.dir(c.id)));
      } catch (e) {
        console.error("[Zenith] loading an extension copy", c.id, e);
      }
    }
  },

  copyOf(id) {
    return this.list.find(c => c.id === id) ?? null;
  },

  // The original's files: its package (an .xpi) or its folder.
  async files(addon, dest) {
    const root = addon.getResourceURI("").spec;
    await IOUtils.remove(dest, { recursive: true, ignoreAbsent: true });
    await IOUtils.makeDirectory(dest, { createAncestors: true });
    if (root.startsWith("jar:")) {
      const xpi = Services.io.newURI(root.slice(4, root.indexOf("!/"))).QueryInterface(Ci.nsIFileURL).file;
      const zip = Cc["@mozilla.org/libjar/zip-reader;1"].createInstance(Ci.nsIZipReader);
      zip.open(xpi);
      try {
        for (const name of zip.findEntries("*")) {
          if (name.endsWith("/") || name.startsWith("META-INF/")) continue;
          const target = PathUtils.join(dest, ...name.split("/"));
          await IOUtils.makeDirectory(PathUtils.parent(target), { createAncestors: true, ignoreExisting: true });
          const stream = zip.getInputStream(name);
          const bin = Cc["@mozilla.org/binaryinputstream;1"].createInstance(Ci.nsIBinaryInputStream);
          bin.setInputStream(stream);
          const bytes = new Uint8Array(bin.readByteArray(bin.available()));
          stream.close();
          await IOUtils.write(target, bytes);
        }
      } finally {
        zip.close();
      }
    } else {
      const src = Services.io.newURI(root).QueryInterface(Ci.nsIFileURL).file.path;
      for (const child of await IOUtils.getChildren(src)) {
        if (PathUtils.filename(child) === "META-INF") continue;
        await IOUtils.copy(child, dest, { recursive: true });
      }
    }
  },

  // Its manifest, made a copy's: its own ID and name, no updates.
  async rename(dest, id, addon) {
    const file = PathUtils.join(dest, "manifest.json");
    const manifest = JSON.parse(await IOUtils.readUTF8(file));
    let name = manifest.name ?? addon.name;
    if (/^__MSG_/.test(name)) name = addon.name;
    manifest.name = `${name} (copy)`;
    if (manifest.short_name) manifest.short_name = `${manifest.short_name} (copy)`.slice(0, 40);
    for (const key of ["browser_specific_settings", "applications"]) {
      if (!manifest[key]?.gecko) continue;
      delete manifest[key].gecko.update_url;
    }
    manifest.browser_specific_settings = { ...(manifest.browser_specific_settings ?? {}), gecko: { ...(manifest.browser_specific_settings?.gecko ?? manifest.applications?.gecko ?? {}), id } };
    delete manifest.applications;
    delete manifest.update_url;
    await IOUtils.writeUTF8(file, JSON.stringify(manifest, null, 2));
  },

  async make(ext) {
    const addon = await this.AM().getAddonByID(ext);
    if (!addon) return null;
    const id = `${ext.replace(/[{}]/g, "").replace(/@/g, "-at-")}-copy@zenith`;
    if (this.copyOf(id) && (await this.AM().getAddonByID(id))) {
      hint(`${addon.name} already has a copy`);
      return id;
    }
    const dest = this.dir(id);
    await this.files(addon, dest);
    await this.rename(dest, id, addon);
    await this.AM().installTemporaryAddon(this.fileOf(dest));
    this.save([...this.list.filter(c => c.id !== id), { id, of: ext, version: addon.version }]);
    // The original in this space, the copy in the others.
    const S = window.ZenithSpaceExtensions, here = window.gZenWorkspaces?.activeWorkspace;
    const all = S?.spaces().map(s => s.uuid) ?? [];
    if (S && here && all.length > 1) {
      const mine = S.runs[ext] ?? [here];
      S.setRuns(ext, mine);
      S.setRuns(id, all.filter(u => !mine.includes(u)));
    }
    hint(`${addon.name} (copy) made: it runs in your other spaces; the original here`);
    return id;
  },

  // The original updated: the copy takes its files again (its storage stays).
  async refresh(id) {
    const c = this.copyOf(id), addon = c && (await this.AM().getAddonByID(c.of));
    if (!addon) return false;
    const dest = this.dir(id);
    await this.files(addon, dest);
    await this.rename(dest, id, addon);
    await this.AM().installTemporaryAddon(this.fileOf(dest));
    this.save(this.list.map(x => (x.id === id ? { ...x, version: addon.version } : x)));
    hint(`${addon.name} (copy) refreshed`);
    return true;
  },

  async remove(id) {
    try {
      await (await this.AM().getAddonByID(id))?.uninstall();
    } catch {}
    await IOUtils.remove(this.dir(id), { recursive: true, ignoreAbsent: true });
    this.save(this.list.filter(c => c.id !== id));
    window.ZenithSpaceExtensions?.setRuns(id, null);
    hint("Copy removed");
  },

  // The right-click items for an extension (or a copy).
  async items(ext) {
    if (!this.on || !ext) return [];
    const c = this.copyOf(ext);
    if (c) {
      const original = await this.AM().getAddonByID(c.of);
      return [
        ...(original && original.version !== c.version ? [["Refresh from the original", () => this.refresh(ext)]] : []),
        ["Remove this copy", () => this.remove(ext)],
      ];
    }
    return [["Copy for other spaces…", () => this.confirm(ext)]];
  },

  async confirm(ext) {
    const addon = await this.AM().getAddonByID(ext);
    if (!addon) return;
    const ok = Services.prompt.confirmEx(window, "Copy for other spaces (experimental)",
      `A second ${addon.name} with its own storage (sign into another account in it), running in your other spaces while the ` +
      "original runs in this one.\n\nThe catches: the copy doesn't update itself (right-click it › Refresh from the original), " +
      "it loads a moment after Zen starts, the extension's desktop app may not talk to it, and Firefox lists it as temporary.",
      Services.prompt.STD_YES_NO_BUTTONS, null, null, null, null, {}) === 0;
    if (ok) this.make(ext).catch(e => {
      console.error("[Zenith] copying an extension", e);
      hint(`Couldn't copy ${addon.name}`);
    });
  },
};

/* --- Links from other apps: ask where they go --------------------------------
   With "Links from other apps" on Ask, a link from another app (mail, chat,
   a login) that none of Zen's Space routing rules sends somewhere stops at
   a small card: pick the space (and so its container) it opens in, with
   "always open <site> there" to turn the choice into a Space routing rule.
   Escape opens it as Zen would have. Rules you already have still apply
   without asking. Firefox hands such links to the window's browserDOMWindow
   (OPEN_EXTERNAL); Zenith waits there for your answer.
   Zen's Space routing (in its Library since Zen 1.24) gains "Ask me each
   time" in each rule's menu of spaces (that rule then asks) and in the
   default for other links (the same as this setting; the two follow each
   other). Zen reads "Ask me each time" as no space, so without Zenith such
   links simply open where you are. Or Space routing opens in a popup of
   Zenith's (Zenith › Links › Space routing opens in). */
const ExternalLinks = {
  PREF: "zenith.plus.external-links",
  ASK: "zenith-ask",
  SAVED: "zenith.internal.links.default",

  init() {
    const hook = () => {
      // window.browserDOMWindow hands back an XPCOM wrapper; the method
      // Firefox calls lives on the script object inside it.
      const bdw = window.browserDOMWindow?.wrappedJSObject ?? window.browserDOMWindow;
      if (!bdw?.openURI || bdw.zenithAsks) return;
      const orig = bdw.openURI;
      bdw.zenithAsks = true;
      bdw.openURI = (...args) => {
        const [uri, , , context] = args;
        if (context === Ci.nsIBrowserDOMWindow.OPEN_EXTERNAL && uri?.spec) this.tidyLater(uri.spec);
        if (context === Ci.nsIBrowserDOMWindow.OPEN_EXTERNAL && this.wanted(uri)) {
          this.ask(uri, () => orig.apply(bdw, args));
          return null;
        }
        return orig.apply(bdw, args);
      };
      onUnload(() => {
        bdw.openURI = orig;
        delete bdw.zenithAsks;
      });
    };
    if (window.browserDOMWindow) hook();
    else window.delayedStartupPromise?.then(hook);
    // Zen's routing of a page that's loading (a link that goes on to a site
    // a rule sends to another space, as Slack's links do through slack.com)
    // stops the load and opens it again in a new tab there. A tab opened just
    // for that load is left with no page at all: it closes. (One with pages
    // of its own keeps them.)
    const opened = e => {
      const tab = e.target, owner = tab.owner, since = Date.now() - 60000;
      if (owner && owner !== tab) setTimeout(() => this.leftBehind(owner, tab), 1500);
      clearTimeout(this.strayTimer);
      this.strayTimer = setTimeout(() => {
        this.closeStrays(since);
        for (const ms of [4000, 12000, 30000, 57000]) setTimeout(() => this.closeStrays(since), ms);
      }, 2500);
    };
    gBrowser.tabContainer.addEventListener("TabOpen", opened);
    onUnload(() => gBrowser.tabContainer.removeEventListener("TabOpen", opened));
    // (As Zen starts, that may happen before Zenith is here: looked for once
    // it has started, and a little later.)
    const scan = () => {
      for (const t of document.querySelectorAll("tab.tabbrowser-tab")) if (t.owner && t.owner !== t) this.leftBehind(t.owner, t);
    };
    let started = Date.now();
    try {
      started = Services.startup.getStartupInfo().process.getTime();
    } catch {}
    Promise.resolve(window.gZenStartup?.promiseInitialized).then(() => {
      for (const ms of [2000, 5000, 9000, 15000, 25000]) {
        setTimeout(() => {
          scan();
          if (Date.now() - started < 180000) this.closeStrays(started);
        }, ms);
      }
    });
    // A link that starts Zen: Zen leaves tabs alone while it starts (they'd
    // be the session's), so its rules (or Ask) apply here once it's ready.
    // (A window Zen opened for them as it started: Zenith's scripts may come
    // after Zen is ready.)
    this.startup();
    this.patchRouting();
    this.patchLibrary();
    const follow = () => this.followSetting();
    Services.prefs.addObserver(this.PREF, follow);
    onUnload(() => Services.prefs.removeObserver(this.PREF, follow));
    window.ZenithLinks = this; // for tools/checks
  },

  routing() {
    return window.gZenSpaceRoutingManager ?? null;
  },

  // The links Zen was started with, as the command line hands them to the
  // window: only strings (a window opened for a link from a page gets
  // more: who opened it, and so on).
  startupLinks() {
    const a = window.arguments?.[0];
    const urls = [];
    try {
      if (!(a instanceof Ci.nsIArray)) return [];
      for (let i = 0; i < a.length; i++) {
        const s = a.queryElementAt(i, Ci.nsISupports);
        if (!(s instanceof Ci.nsISupportsString)) return [];
        urls.push(s.data);
      }
    } catch {
      return [];
    }
    return urls.map(u => u.trim()).filter(u => /^https?:/i.test(u));
  },

  async startup() {
    let started = Date.now();
    try {
      started = Services.startup.getStartupInfo().process.getTime();
    } catch {}
    // (Any window Zen restored may be the one; only links from its start.)
    const urls = Date.now() - started < 120000 ? this.startupLinks() : [];
    this.startupState = urls.length ? "links" : "none"; // (for tools/checks)
    if (!urls.length) return;
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const wait = async (ok, tries) => {
      for (let i = 0; i < tries && !ok(); i++) await sleep(100);
    };
    await wait(() => window.gZenStartup?.isReady, 300);
    // (Zen's window sync copies a window's first tab to the other windows
    // once it's started: after that, so its copies go when it goes.)
    await Promise.race([window.gZenStartup?.promiseInitialized, sleep(20000)]);
    await sleep(600);
    // (Zen reads its rules from disk as it starts.)
    await wait(() => this.routing()?.getAllRoutes?.().length, 30);
    for (const url of urls) {
      let tabs = [];
      for (let i = 0; i < 100 && !tabs.length; i++) {
        tabs = this.tabsFor(url, started);
        if (!tabs.length) await sleep(150);
      }
      // (Zen may open more than one for it, a moment apart.)
      await sleep(1500);
      tabs = this.tabsFor(url, started);
      this.startupState = `routing ${tabs.length}`;
      if (tabs.length) await this.route(tabs, url).catch(e => console.error("[Zenith] links: a link that started Zen", e));
      this.startupState = `routed ${tabs.length}`;
    }
  },

  // Every tab this start opened for a link, in any window: Zen may open
  // more than one (the window's first tab, one it routes itself, or one
  // that never loads, a link handed on to an app). Found by where it went,
  // the link it started from (links often redirect), what its address bar
  // shows, or the page it's waiting to load.
  tabsFor(url, started = 0) {
    const bare = u => (u || "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
    const urlsOf = t => {
      const b = t.linkedBrowser, out = [b?.currentURI?.spec, b?.userTypedValue, b?.documentURI?.spec];
      try {
        out.push(SessionStore.getLazyTabValue(t, "url"));
      } catch {}
      try {
        const h = b?.browsingContext?.sessionHistory;
        for (let i = 0; i < (h?.count ?? 0); i++) {
          const e = h.getEntryAtIndex(i);
          out.push(e.originalURI?.spec, e.URI?.spec);
        }
      } catch {}
      return out;
    };
    // (Not one the session brought back with the same page: those were
    // last used before this start. A tab never selected says 0.)
    const fresh = t => t.selected || !(t.lastAccessed > 0 && t.lastAccessed < started);
    // A dead one: the link handed on to an app (Slack's login link opens
    // Slack) leaves its tab with no page, sometimes no browser at all: only
    // its title says the link. Those go, the session's too.
    const dead = t => this.dead(t) && bare(t.label) === bare(url);
    const out = [];
    for (const w of Services.wm.getEnumerator("navigator:browser")) {
      if (w.closed || w.zenithFloatFrom) continue;
      // (Every space's: Zen's gBrowser.tabs is the space you're in.)
      for (const t of w.document.querySelectorAll("tab.tabbrowser-tab")) {
        if (t.pinned || t.closing || t.hasAttribute("zen-essential") || t.hasAttribute("zen-empty-tab")) continue;
        if ((fresh(t) && urlsOf(t).some(u => u && bare(u) === bare(url))) || dead(t)) out.push(t);
      }
    }
    return out;
  },

  leftBehind(owner, tab) {
    if (!owner.isConnected || owner.closing || owner.pinned || owner.hasAttribute("zen-essential") || !tab.isConnected) return;
    // Zen can leave the source tab at about:blank after routing within the
    // current workspace. Its label still names the source URL, and the new
    // tab's first history entry identifies that same URL. Check this before
    // the same-workspace fast path and before treating a never-ending load as
    // proof that the tab is alive.
    const from = this.startedAt(tab);
    const ownerURL = owner.linkedBrowser?.currentURI?.spec ?? "";
    const blank = u => !u || /^about:(blank|newtab|home)$/.test(u);
    const key = u => (u || "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
    if (from && blank(ownerURL) && key(owner.label) === key(from)) {
      this.close(owner);
      return;
    }
    // A routed tab can prove that its still-loading owner is only the copy
    // left at the link, even when Zen kept both tabs in the same workspace.
    if (this.strays(Date.now() - 60000).includes(owner)) {
      this.close(owner);
      return;
    }
    if (owner.getAttribute("zen-workspace-id") === tab.getAttribute("zen-workspace-id")) return; // (not moved: not routing)
    const b = owner.linkedBrowser;
    if (b?.webProgress?.isLoadingDocument || !blank(b?.currentURI?.spec)) return;
    try {
      const h = b?.browsingContext?.sessionHistory;
      for (let i = 0; i < (h?.count ?? 0); i++) if (!blank(h.getEntryAtIndex(i).URI?.spec)) return;
    } catch {}
    this.close(owner);
  },

  // A link from another app while Zen runs: any tab it leaves with no page
  // (handed on to an app, or stopped and opened again elsewhere, in this
  // space or another), closes in the seconds after.
  tidyLater(url) {
    const since = Date.now() - 1000;
    for (const ms of [2500, 6000, 15000]) {
      setTimeout(() => {
        for (const t of this.tabsFor(url, since)) if (this.dead(t)) this.close(t);
        this.closeStrays(since);
      }, ms);
    }
  },

  // A link from Slack (and others) reaches the browser twice as Zen starts
  // or routes it: one tab goes on (slack.com, then Jira) in the space and
  // container its rule says; the other stays at the link itself with nothing
  // in it, in the space you were in. That one: a tab still at the address
  // another tab started from and went on from, with nothing else in its
  // history, opened since `since`. (Found in a real session: the left tab's
  // one entry is the Slack link; the good one's first entry came from it.)
  strays(since = 0) {
    const bare = u => (u || "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
    const tabs = [];
    for (const w of Services.wm.getEnumerator("navigator:browser")) {
      if (!w.closed && !w.zenithFloatFrom) tabs.push(...w.document.querySelectorAll("tab.tabbrowser-tab"));
    }
    const history = t => {
      const out = [];
      try {
        const h = t.linkedBrowser?.browsingContext?.sessionHistory;
        for (let i = 0; i < (h?.count ?? 0); i++) out.push(h.getEntryAtIndex(i));
      } catch {}
      return out;
    };
    const wentOn = new Map();
    for (const t of tabs) {
      const from = this.startedAt(t);
      if (from) {
        const key = bare(from), copies = wentOn.get(key) ?? [];
        copies.push(t);
        wentOn.set(key, copies);
      }
    }
    if (!wentOn.size) return [];
    return tabs.filter(t => {
      if (t.pinned || t.closing || t.hasAttribute("zen-essential") || t.hasAttribute("zen-empty-tab") || !t.linkedBrowser) return false;
      if (history(t).length > 1) return false;
      const current = t.linkedBrowser.currentURI?.spec ?? "";
      const blank = !current || /^about:(blank|newtab|home)$/.test(current);
      const label = blank ? bare(t.label) : "";
      const source = label && wentOn.has(label) ? label : bare(current);
      const namedDangling = blank && source === label && !!label;
      if (!namedDangling && t.lastAccessed > 0 && t.lastAccessed < since) return false;
      // The app handoff can leave a blank, still-loading tab whose label is
      // the source URL. Session restore may make that tab old by lastAccessed,
      // so an exact label match to another tab's starting URL is sufficient.
      return (wentOn.get(source) ?? []).some(other => other !== t);
    });
  },

  closeStrays(since) {
    for (const t of this.strays(since)) this.close(t);
  },

  // The URL this tab was opened from, including redirects that leave only
  // one live history entry and the copy retained in session restore data.
  startedAt(t) {
    const bare = u => (u || "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
    const b = t.linkedBrowser, current = bare(b?.currentURI?.spec);
    const entries = [];
    try {
      const h = b?.browsingContext?.sessionHistory;
      for (let i = 0; i < (h?.count ?? 0); i++) entries.push(h.getEntryAtIndex(i));
    } catch {}
    const first = entries[0], original = first?.originalURI?.spec;
    if (original && bare(original) !== bare(first.URI?.spec)) return original;
    if (entries.length === 1 && first?.URI?.spec && bare(first.URI.spec) !== current) return first.URI.spec;
    try {
      const state = JSON.parse(SessionStore.getTabState(t));
      const saved = state.entries ?? [], savedFirst = saved[0];
      const savedOriginal = savedFirst?.originalURI;
      if (savedOriginal && bare(savedOriginal) !== bare(savedFirst?.url)) return savedOriginal;
      const savedStart = savedFirst?.url;
      if (saved.length === 1 && savedStart && bare(savedStart) !== current) return savedStart;
    } catch {}
    return null;
  },

  // No page in it: no browser, or a blank one that's done loading.
  dead(t) {
    const b = t.linkedBrowser;
    return !b || !t.linkedPanel || (["", "about:blank"].includes(b.currentURI?.spec ?? "") && !b.webProgress?.isLoadingDocument);
  },

  close(t) {
    try {
      const id = t.id;
      if (t.ownerDocument.defaultView.gBrowser.tabs.length <= 1) return; // (a window's last tab: its window would go)
      t.ownerDocument.defaultView.gBrowser.removeTab(t, { animate: false, skipPermitUnload: true });
      if (id) for (const ms of [1500, 5000]) setTimeout(() => this.sweep(id, null), ms);
    } catch (e) {
      console.error("[Zenith] links: closing a tab", e);
    }
  },

  // A link opened from another app, routed as Zen would have: the space
  // its rule (or the default for other links) names, or the card to ask.
  // One tab is kept for it.
  async route(tabs, url) {
    if (!Array.isArray(tabs)) tabs = [tabs];
    const R = this.routing(), uri = Services.io.newURI(url);
    const settle = space => this.settle(tabs, url, space);
    if (R && this.spaces().length > 1 && this.wanted(uri)) {
      return this.ask(uri, () => settle(gZenWorkspaces.getWorkspaceFromId(gZenWorkspaces.activeWorkspace)));
    }
    const id = R && this.spaces().length > 1 ? R.routeUri(url, { fromExternal: true }) : null;
    return settle(gZenWorkspaces.getWorkspaceFromId?.(id) ?? null);
  },

  // One tab for the link: one already in the space (and its container), or
  // the best of them placed there (the one that loaded, in this window);
  // the others close, with their copies in other windows (Zen's window
  // sync makes them).
  async settle(tabs, url, space) {
    tabs = tabs.filter(t => t.isConnected && !t.closing);
    if (!tabs.length) return null;
    const here = t => t.ownerDocument?.defaultView === window;
    // (Only one that loaded counts: one that never did, a link handed on to
    // an app, has no page, and no space Zen can move it from.)
    const alive = t => !this.dead(t);
    const fits = t => alive(t) && here(t) && (!space || (t.getAttribute("zen-workspace-id") === space.uuid && (!space.containerTabId || t.userContextId === space.containerTabId)));
    const best = tabs.filter(alive).sort((a, b) => here(b) - here(a))[0] ?? null;
    // None has a page: the link went on to an app, which has it. Not opened
    // again (that would hand it on twice); the empty tabs close.
    if (!best) {
      for (const t of tabs) this.close(t);
      return null;
    }
    const keep = tabs.find(fits) ?? (space ? this.place(best, url, space) : best);
    for (const t of tabs) {
      if (t === keep || !t.isConnected || t.closing || (keep.id && t.id === keep.id)) continue;
      this.close(t);
    }
    // (Opened again in its space: if that hands it on to an app too, its
    // empty tab closes.)
    if (keep !== best) this.closeIfHandedOn(keep);
    if (space && gZenWorkspaces.activeWorkspace !== space.uuid) await gZenWorkspaces.changeWorkspaceWithID(space.uuid);
    if (keep.ownerDocument?.defaultView === window) gBrowser.selectedTab = keep;
    return keep;
  },

  closeIfHandedOn(tab) {
    const since = Date.now();
    let loading = false;
    const check = () => {
      if (!tab.isConnected || tab.closing) return;
      const b = tab.linkedBrowser;
      if (b?.webProgress?.isLoadingDocument) loading = true;
      if (b && !["", "about:blank"].includes(b.currentURI?.spec ?? "")) return; // (a page: it stays)
      if ((loading || Date.now() - since > 6000) && this.dead(tab)) {
        if (tab.ownerDocument.defaultView.gBrowser.visibleTabs.length > 1) this.close(tab);
        return;
      }
      if (Date.now() - since < 30000) setTimeout(check, 500);
    };
    setTimeout(check, 1000);
  },

  sweep(id, keep) {
    for (const w of Services.wm.getEnumerator("navigator:browser")) {
      for (const t of [...w.document.querySelectorAll("tab.tabbrowser-tab")]) if (t.id === id && t !== keep && !t.closing) w.gBrowser.removeTab(t, { animate: false });
    }
  },

  // Into a space, and its container (a tab can't change container: opened
  // again in it; with no tab, opened there). The tab it's now in.
  place(tab, url, space) {
    if (!tab || (space.containerTabId && (tab.userContextId ?? 0) !== space.containerTabId)) {
      const fresh = gBrowser.addTrustedTab(url, { userContextId: space.containerTabId || 0, skipRoute: true });
      gZenWorkspaces.moveTabToWorkspace(fresh, space.uuid);
      return fresh;
    }
    if (tab.ownerDocument?.defaultView !== window) tab = gBrowser.adoptTab(tab, { selectTab: false }) ?? tab;
    if (tab.getAttribute("zen-workspace-id") !== space.uuid) gZenWorkspaces.moveTabToWorkspace(tab, space.uuid);
    return tab;
  },

  // The setting and Zen's default for links no rule matches follow each
  // other: "Ask each time" here is "Ask me each time" there, and back.
  followSetting() {
    const R = this.routing();
    if (!R?.getDefaultExternalRoute) return;
    const ask = Services.prefs.getStringPref(this.PREF, "") === "ask";
    try {
      const now = R.getDefaultExternalRoute();
      if (ask && now !== this.ASK) {
        Services.prefs.setStringPref(this.SAVED, now);
        R.setDefaultExternalRoute(this.ASK);
        R.saveRoutes();
      } else if (!ask && now === this.ASK) {
        R.setDefaultExternalRoute(Services.prefs.getStringPref(this.SAVED, "") || "most-recent-space");
        R.saveRoutes();
      }
    } catch (e) {
      console.error("[Zenith] links: Space routing default", e);
    }
  },

  // Zen's routing is one module for every window: patched once. Its default
  // for other links set to "Ask me each time" (from the Library, the popup
  // or Zenith) is this setting's Ask, and back; and Space routing opens in
  // the Library or in Zenith's popup, as Zenith › Links has it.
  patchRouting() {
    const R = this.routing();
    if (!R || R.zenithSetDefault) return;
    const setDefault = (R.zenithSetDefault = R.setDefaultExternalRoute);
    R.setDefaultExternalRoute = function (type) {
      setDefault.call(this, type);
      try {
        if (type === "zenith-ask") Services.prefs.setStringPref("zenith.plus.external-links", "ask");
        else {
          Services.prefs.setStringPref("zenith.internal.links.default", type);
          if (Services.prefs.getStringPref("zenith.plus.external-links", "") === "ask") Services.prefs.clearUserPref("zenith.plus.external-links");
        }
      } catch {}
    };
    const open = (R.zenithOpen = R.openSpaceRoutingSettings);
    R.openSpaceRoutingSettings = function (win) {
      if (Services.prefs.getStringPref("zenith.plus.routing-in", "library") === "popup" && win?.ZenithLinks?.editor) return win.ZenithLinks.editor();
      return open.call(this, win);
    };
  },

  ASK_LABEL: "Ask me each time",

  // In the Library: "Ask me each time" in the menu both of its pickers open
  // (a rule's space, and the default for other links), after "Most recent
  // space"; rows and pickers set to it say so. The Library is the window's
  // own (a custom element), so each window does this for its own.
  patchLibrary() {
    const showing = e => {
      const menu = e.target;
      if (!menu.classList?.contains("zen-library-routing-menu")) return;
      for (const old of menu.querySelectorAll(".zenith-route-ask")) old.remove();
      const anchor = menu.anchorNode, section = anchor?.getRootNode?.()?.host;
      const value = anchor?.closest?.(".zen-library-routing-footer") ? this.routing()?.getDefaultExternalRoute() : section?.draft?.openIn;
      const item = document.createXULElement("menuitem");
      item.className = "zenith-route-ask";
      item.dataset.value = this.ASK;
      item.setAttribute("label", this.ASK_LABEL);
      item.setAttribute("type", "radio");
      item.setAttribute("name", "zen-library-routing-space");
      const recent = menu.querySelector('menuitem[data-value="most-recent-space"]');
      if (value === this.ASK) {
        recent?.removeAttribute("checked");
        item.setAttribute("checked", "true");
      }
      const line = document.createXULElement("menuseparator");
      line.className = "zenith-route-ask";
      if (recent) recent.after(item, line);
      else menu.prepend(item, line);
    };
    document.addEventListener("popupshowing", showing, true);
    onUnload(() => document.removeEventListener("popupshowing", showing, true));
    const links = this;
    customElements.whenDefined("zen-library-space-routing-section").then(() => {
      const proto = customElements.get("zen-library-space-routing-section")?.prototype;
      if (!proto || "zenithUpdated" in proto) return;
      const orig = (proto.zenithUpdated = proto.updated);
      proto.updated = function (...args) {
        orig?.apply(this, args);
        try {
          links.relabel(this);
        } catch (e) {
          console.error("[Zenith] Space routing in the Library", e);
        }
      };
      onUnload(() => {
        proto.updated = orig;
        delete proto.zenithUpdated;
      });
    });
  },

  // The section draws a destination it doesn't know as "Most recent space":
  // those set to ask say "Ask me each time" (and go back when changed).
  relabel(section) {
    const R = this.routing(), rootNode = section.renderRoot ?? section.shadowRoot ?? section;
    if (!R) return;
    const set = (node, ask) => {
      if (!node) return;
      if (ask) {
        node.removeAttribute("data-l10n-id");
        node.textContent = this.ASK_LABEL;
        node.dataset.zenithAsk = "true";
      } else if (node.dataset.zenithAsk) {
        delete node.dataset.zenithAsk;
        node.setAttribute("data-l10n-id", "library-space-routing-most-recent-space");
      }
    };
    // (Rows come in the order the section shows them, its search applied.)
    const q = String(section.searchQuery ?? "").toLowerCase();
    const name = id => this.spaces().find(s => s.uuid === id)?.name ?? "";
    const shown = (section.routes ?? []).filter(r => !q || r.reference.toLowerCase().includes(q) || name(r.openIn).toLowerCase().includes(q));
    rootNode.querySelectorAll(".zen-library-routing-row").forEach((row, i) => {
      set(row.querySelector(".zen-library-routing-destination .zen-library-routing-value"), shown[i]?.openIn === this.ASK);
    });
    set(rootNode.querySelector(".zen-library-routing-form .zen-library-routing-select-name"), section.draft?.openIn === this.ASK);
    set(rootNode.querySelector(".zen-library-routing-footer .zen-library-routing-select-name"), R.getDefaultExternalRoute() === this.ASK);
  },

  // Zenith's Space routing popup (Zenith › Links › Space routing opens in:
  // a popup): every rule on one card, changed where it stands. A rule is
  // kept once its pattern reads (an empty one would catch every link); the
  // first rule that matches wins, as in Zen.
  editor() {
    const R = this.routing();
    if (!R) return;
    document.getElementById("zenith-routing")?.remove();
    const card = el("div", { id: "zenith-routing" });
    const box = el("div", { id: "zenith-routing-box", role: "dialog", "aria-label": "Space routing" });
    const head = el("div", { class: "zth-sr-head" });
    const title = el("span", { class: "zth-sr-title" });
    title.textContent = "Space routing";
    const x = el("button", { class: "zth-sr-x", type: "button", title: "Close (Esc)" });
    x.textContent = "✕";
    head.append(title, x);
    const lede = el("div", { class: "zth-sr-lede" });
    lede.textContent = "A link that matches a rule opens in that rule's space; the first rule that matches wins.";
    const list = el("div", { class: "zth-sr-list" });
    const empty = el("div", { class: "zth-sr-empty" });
    empty.textContent = "No rules yet.";
    const add = el("button", { class: "zth-sr-add", type: "button" });
    add.textContent = "+ Add a rule";
    const foot = el("div", { class: "zth-sr-default" });
    const footLabel = el("span", {});
    footLabel.textContent = "Links from other apps no rule catches open in";
    const buttons = el("div", { class: "zth-sr-buttons" });
    const library = el("button", { class: "zth-sr-link", type: "button" });
    library.textContent = "Open in the Library";
    const done = el("button", { class: "zth-sr-done", type: "button" });
    done.textContent = "Done";
    buttons.append(library, done);

    const select = (options, value) => {
      const s = el("select", { class: "zth-sr-select" });
      for (const [v, label, group] of options) {
        const o = el("option", { value: v });
        o.textContent = label;
        if (group) o.dataset.group = group;
        s.append(o);
      }
      s.value = options.some(o => o[0] === value) ? value : options[0][0];
      return s;
    };
    const destinations = () => [
      ["most-recent-space", "Most recent space"],
      [this.ASK, this.ASK_LABEL],
      ...this.spaces().map(s => {
        let icon = "";
        try {
          icon = gZenWorkspaces.workspaceHasIcon(s) ? gZenWorkspaces.getWorkspaceIcon(s) : "";
        } catch {}
        return [s.uuid, `${icon && !icon.endsWith(".svg") ? `${icon} ` : ""}${s.name}`];
      }),
    ];
    const TYPES = [["contains", "contains"], ["equal-to", "is exactly"], ["regex", "matches regex"]];
    const valid = (type, ref) => {
      if (!ref.trim()) return false;
      if (type !== "regex") return true;
      try {
        void new RegExp(ref);
        return true;
      } catch {
        return false;
      }
    };
    const save = () => R.saveRoutes();

    // One rule: [contains ▾] [pattern] → [space ▾] [✕]. A new one exists
    // in Zen once its pattern reads.
    const row = route => {
      const r = el("div", { class: "zth-sr-row" });
      const type = select(TYPES, route?.matchType ?? "contains");
      type.setAttribute("aria-label", "How the link is matched");
      const ref = el("input", { type: "text", class: "zth-sr-ref", spellcheck: "false", "aria-label": "Address or part of it" });
      ref.value = route?.reference ?? "";
      const hint = () => (ref.placeholder = type.value === "regex" ? "zen-browser\\.app" : "zen-browser.app");
      hint();
      const arrow = el("span", { class: "zth-sr-arrow", "aria-hidden": "true" });
      arrow.textContent = "→";
      const where = select(destinations(), route?.openIn ?? "most-recent-space");
      where.setAttribute("aria-label", "Open it in");
      const del = el("button", { class: "zth-sr-del", type: "button", title: "Remove this rule" });
      del.textContent = "✕";
      r.append(type, ref, arrow, where, del);
      let current = route;
      const commit = () => {
        const ok = valid(type.value, ref.value);
        ref.toggleAttribute("invalid", !!ref.value.trim() && !ok);
        if (!ok) return;
        current ??= R.createNewRoute();
        current = { ...current, matchType: type.value, reference: ref.value.trim(), openIn: where.value };
        R.updateRoute(current);
        save();
      };
      type.addEventListener("change", () => {
        hint();
        commit();
      });
      where.addEventListener("change", commit);
      ref.addEventListener("change", commit);
      ref.addEventListener("input", () => ref.toggleAttribute("invalid", !!ref.value.trim() && !valid(type.value, ref.value)));
      ref.addEventListener("keydown", e => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      });
      del.addEventListener("click", () => {
        if (current) {
          R.removeRoute(current.id);
          save();
        }
        r.remove();
        empty.hidden = !!list.querySelector(".zth-sr-row");
      });
      return r;
    };
    for (const route of R.getAllRoutes()) list.append(row(route));
    empty.hidden = !!list.querySelector(".zth-sr-row");
    add.addEventListener("click", () => {
      const r = row(null);
      list.append(r);
      empty.hidden = true;
      r.querySelector(".zth-sr-ref").focus();
    });
    const def = select(destinations(), R.getDefaultExternalRoute());
    def.setAttribute("aria-label", "Where links no rule catches open");
    def.addEventListener("change", () => {
      R.setDefaultExternalRoute(def.value);
      save();
    });
    foot.append(footLabel, def);

    const esc = e => {
      if (e.key !== "Escape" || !card.isConnected) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    const close = () => {
      window.removeEventListener("keydown", esc, true);
      // (A pattern still being typed is kept, if it reads.)
      for (const input of list.querySelectorAll(".zth-sr-ref")) input.dispatchEvent(new Event("change"));
      card.remove();
      gBrowser.selectedBrowser?.focus();
    };
    window.addEventListener("keydown", esc, true);
    x.addEventListener("click", close);
    done.addEventListener("click", close);
    library.addEventListener("click", () => {
      close();
      R.zenithOpen?.call(R, window);
    });
    card.addEventListener("mousedown", e => e.target === card && close());
    box.append(head, lede, list, empty, add, foot, buttons);
    card.append(box);
    (document.getElementById("zen-main-app-wrapper") ?? document.body).append(card);
    (list.querySelector(".zth-sr-ref") ?? add).focus();
  },

  spaces() {
    try {
      return gZenWorkspaces.workspaceEnabled ? gZenWorkspaces.getWorkspaces() ?? [] : [];
    } catch {
      return [];
    }
  },

  // Ask only for web links, with more than one space: when the first rule
  // that matches says "Ask me each time", or when none matches and the
  // default is to ask.
  wanted(uri) {
    if (!/^https?$/.test(uri?.scheme ?? "") || this.spaces().length < 2) return false;
    const route = this.rule(uri);
    if (route) return route.openIn === this.ASK;
    return Services.prefs.getStringPref(this.PREF, "") === "ask" || this.routing()?.getDefaultExternalRoute?.() === this.ASK;
  },

  rule(uri) {
    const R = this.routing();
    try {
      return R?.getAllRoutes().find(route => R.isRouteMatching(uri.spec, route)) ?? null;
    } catch {
      return null;
    }
  },

  ask(uri, open) {
    // (The same link asked about again: the card already up stays.)
    if (this.pending?.spec === uri.spec) return;
    this.pending?.cancel();
    const host = uri.host.replace(/^www\./, "");
    const card = el("div", { id: "zenith-linkask" });
    const box = el("div", { id: "zenith-linkask-box" });
    const head = el("div", { class: "zth-la-head" });
    head.textContent = "Open a link from another app";
    const site = el("div", { class: "zth-la-site" });
    site.textContent = uri.spec.length > 90 ? uri.spec.slice(0, 90) + "…" : uri.spec;
    const list = el("div", { class: "zth-la-list" });
    const always = el("label", { class: "zth-la-always" });
    const tick = el("input", { type: "checkbox" });
    always.append(tick, document.createTextNode(` Always open ${host} there (a Space routing rule)`));
    const foot = el("div", { class: "zth-la-foot" });
    foot.textContent = "↑↓ or 1–9 choose · Enter opens · Esc opens it as usual";
    const done = () => {
      card.remove();
      this.pending = null;
    };
    const asked = this.rule(uri);
    const choose = async space => {
      done();
      if (tick.checked) this.remember(host, space.uuid, !!asked);
      if (gZenWorkspaces.activeWorkspace !== space.uuid) await gZenWorkspaces.changeWorkspaceWithID(space.uuid);
      open();
    };
    const spaces = this.spaces();
    let selected = Math.max(0, spaces.findIndex(s => s.uuid === gZenWorkspaces.activeWorkspace));
    const rows = spaces.map((space, i) => {
      const row = el("button", { class: "zth-la-row", type: "button" });
      const name = el("span", { class: "zth-la-name" });
      name.textContent = `${i + 1}  ${space.name}`;
      const box2 = el("span", { class: "zth-la-container" });
      let container = "";
      try {
        if (space.containerTabId) container = ContextualIdentityService.getUserContextLabel(space.containerTabId);
      } catch {}
      box2.textContent = [container && `container: ${container}`, space.uuid === gZenWorkspaces.activeWorkspace && "here"].filter(Boolean).join(" · ");
      row.append(name, box2);
      row.addEventListener("click", () => choose(space));
      list.append(row);
      return row;
    });
    const mark = () => rows.forEach((r, i) => r.toggleAttribute("selected", i === selected));
    mark();
    box.append(head, site, list, always, foot);
    card.append(box);
    card.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        e.preventDefault();
        done();
        open();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        selected = (selected + (e.key === "ArrowDown" ? 1 : spaces.length - 1)) % spaces.length;
        mark();
      } else if (e.key === "Enter" && e.target !== tick) {
        e.preventDefault();
        choose(spaces[selected]);
      } else if (/^[1-9]$/.test(e.key) && spaces[+e.key - 1]) {
        e.preventDefault();
        choose(spaces[+e.key - 1]);
      }
    });
    (document.getElementById("zen-main-app-wrapper") ?? document.body).append(card);
    window.focus();
    rows[selected]?.focus();
    this.pending = { cancel: () => { done(); open(); }, choose, spaces, tick, spec: uri.spec };
  },

  // "Always open <site> there": a Space routing rule, as Zen's own dialog
  // would make (contains <site> → that space). When an "ask" rule asked, the
  // new one goes first, or the asking rule would still win.
  remember(host, spaceId, first = false) {
    const R = this.routing();
    if (!R?.createNewRoute) return;
    const route = R.createNewRoute();
    route.reference = host;
    route.matchType = "contains";
    route.openIn = spaceId;
    R.updateRoute(route);
    if (first) {
      // Zen keeps rules in a list and finds them by id; moving every rule's
      // contents down one place puts the new rule at the top.
      const all = R.getAllRoutes();
      const wanted = [all.at(-1), ...all.slice(0, -1)];
      all.forEach((slot, i) => R.updateRoute({ ...wanted[i], id: slot.id }));
    }
    R.saveRoutes();
  },
};

/* --- Blend with the page -------------------------------------------------------
   With "Blend with the page" on, the glass (sidebar, the window around the
   page, panels) takes the colour along the top of the page you're on, so
   the frame runs into the page, as the Blended Addressbar mod does. A thin
   strip at the top of the page is drawn small (drawSnapshot) and averaged
   when you switch tabs, when a page has loaded, and every couple of seconds
   while the window is in front (pages change colour as you scroll). Core
   mixes it in at 30%, enough to read and not so much that text on the
   glass gets hard to read. */
const PageBlend = {
  PREF: "zenith.plus.blend",

  get on() {
    return Services.prefs.getStringPref(this.PREF, "") === "on";
  },

  init() {
    const update = () => this.update();
    const soon = () => this.sampleSoon();
    Services.prefs.addObserver(this.PREF, update);
    gBrowser.tabContainer.addEventListener("TabSelect", soon);
    this.listener = {
      onStateChange: (browser, webProgress, request, flags) => {
        if (browser === gBrowser.selectedBrowser && webProgress.isTopLevel && flags & Ci.nsIWebProgressListener.STATE_STOP) soon();
      },
    };
    gBrowser.addTabsProgressListener(this.listener);
    onUnload(() => {
      Services.prefs.removeObserver(this.PREF, update);
      gBrowser.tabContainer.removeEventListener("TabSelect", soon);
      gBrowser.removeTabsProgressListener(this.listener);
      clearInterval(this.timer);
    });
    window.ZenithBlend = this; // for tools/checks
    update();
  },

  update() {
    clearInterval(this.timer);
    if (!this.on) {
      root.removeAttribute("zenith-blend");
      root.style.removeProperty("--zth-page-tint");
      return;
    }
    root.setAttribute("zenith-blend", "on");
    this.timer = setInterval(() => {
      if (document.hasFocus()) this.sample();
    }, 2000);
    this.sample();
  },

  sampleSoon() {
    if (!this.on) return;
    clearTimeout(this.soonTimer);
    this.soonTimer = setTimeout(() => this.sample(), 120);
  },

  async sample() {
    const b = gBrowser.selectedBrowser;
    const w = Math.max(1, Math.round(b?.clientWidth ?? 0));
    if (!b || w < 10 || !this.on) return;
    try {
      const bitmap = await b.drawSnapshot(0, 0, w, 8, 0.2, "white");
      const c = document.createElementNS(HTML_NS, "canvas");
      c.width = bitmap.width;
      c.height = bitmap.height;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close?.();
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let r = 0, g = 0, bl = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        r += d[i];
        g += d[i + 1];
        bl += d[i + 2];
        n++;
      }
      if (!n || !this.on || b !== gBrowser.selectedBrowser) return;
      const tint = `rgb(${Math.round(r / n)} ${Math.round(g / n)} ${Math.round(bl / n)})`;
      if (tint !== this.tint) {
        this.tint = tint;
        root.style.setProperty("--zth-page-tint", tint);
      }
    } catch (e) {
      // Pages that can't be drawn (some internal ones) keep the last colour.
    }
  },
};

/* --- What's playing, one answer for everything (docs/reference.md §3) ----
   Every tab with media, in every space: the bar, its hover player, the Dash
   and Media art read this, never their own guess. Ranked: playing and
   audible first (the newest to start), then playing but muted, then paused
   (the latest touched). A sound under a second never takes over; a muted
   or paused source never displaces an audible one. "Keep the one I chose"
   (Bars › Which source the bar shows) holds the source you last played,
   paused or picked while it still has media. */
const MediaHub = {
  sources: new Map(), // tab → { started, touched }
  picked: null,

  init() {
    window.ZenithMedia = this;
    const changed = e => {
      const c = e.detail?.changed ?? [];
      if (!c.includes("soundplaying") && !c.includes("muted")) return;
      const s = this.add(e.target);
      if (s && c.includes("soundplaying") && e.target.hasAttribute("soundplaying")) s.started = Date.now();
      this.soon(c.includes("soundplaying") ? 1100 : 0);
    };
    const gone = e => {
      this.sources.delete(e.target);
      if (this.picked === e.target) this.picked = null;
      if (this.chosen?.tab === e.target) this.chosen = null;
      this.soon();
    };
    // (On the window, not the tab strip: tabs of other spaces and the
    // essentials send theirs too, as Zen's own media cards rely on.)
    window.addEventListener("TabAttrModified", changed);
    window.addEventListener("TabClose", gone);
    window.addEventListener("TabBrowserDiscarded", gone);
    onUnload(() => {
      window.removeEventListener("TabAttrModified", changed);
      window.removeEventListener("TabClose", gone);
      window.removeEventListener("TabBrowserDiscarded", gone);
    });
    // Media already playing (or paused) in any space when Zen starts.
    for (const t of new Set(window.gZenWorkspaces?.allStoredTabs ?? gBrowser.tabs)) if (this.ctrl(t)?.isActive || t.hasAttribute("soundplaying")) this.add(t);
    this.soon();
  },

  ctrl(tab) {
    try {
      return tab?.linkedBrowser?.browsingContext?.mediaController ?? null;
    } catch {
      return null;
    }
  },

  add(tab) {
    if (!tab?.isConnected) return null;
    let s = this.sources.get(tab);
    if (!s) {
      s = { started: tab.hasAttribute("soundplaying") ? Date.now() - 2000 : 0, touched: 0 };
      this.sources.set(tab, s);
      const c = this.ctrl(tab);
      for (const t of ["playbackstatechange", "metadatachange", "deactivated", "activated"]) c?.addEventListener(t, () => this.soon());
    }
    return s;
  },

  state(tab) {
    const c = this.ctrl(tab), sound = tab.hasAttribute("soundplaying");
    const playing = !!c?.isPlaying || sound;
    if (playing && sound && !tab.hasAttribute("muted")) return "playing";
    if (playing) return tab.hasAttribute("muted") ? "muted" : "playing";
    return c?.isActive ? "paused" : null;
  },

  // Every source, best first.
  list() {
    const now = Date.now(), out = [];
    for (const [tab, s] of this.sources) {
      if (!tab.isConnected) {
        this.sources.delete(tab);
        continue;
      }
      const state = this.state(tab);
      if (!state) continue;
      // (Playing for under a second: below everything playing, so a ping
      // never takes the bar.)
      const settled = state !== "playing" || now - s.started >= 1000;
      const rank = state === "playing" ? (settled ? 0 : 2) : state === "muted" ? 1 : 3;
      out.push({ tab, state, rank, at: state === "paused" ? s.touched || s.started : s.started });
    }
    return out.sort((a, b) => a.rank - b.rank || b.at - a.at);
  },

  // The source the bar shows.
  get current() {
    const all = this.list();
    if (this.picked && Services.prefs.getStringPref("zenith.bar.media-pick", "") === "kept") {
      const kept = all.find(s => s.tab === this.picked);
      if (kept && (kept.state !== "paused" || !all.some(s => s.rank === 0 && s.tab !== this.picked))) return kept;
    }
    // One you went to with Shift+wheel: shown until another starts playing.
    const chosen = this.chosen && all.find(s => s.tab === this.chosen.tab);
    if (chosen && !all.some(s => s.tab !== chosen.tab && s.state === "playing" && s.at > this.chosen.at)) return chosen;
    return all[0] ?? null;
  },

  // You played, paused or chose it: it stays (with "Keep the one I chose").
  touch(tab) {
    const s = this.add(tab);
    if (s) s.touched = Date.now();
    this.picked = tab;
    this.soon();
  },

  // The next source after the shown one, or the one before (the wheel over
  // the bar's media module or its popup).
  cycle(by = 1) {
    // (In the order the sources came: the list's own order changes as you
    // pick, which made up and down walk different lists.)
    const order = [...this.sources.keys()];
    const all = this.list().sort((a, b) => order.indexOf(a.tab) - order.indexOf(b.tab)), i = all.findIndex(s => s.tab === this.current?.tab);
    if (all.length < 2) return;
    const tab = all[(i + by + all.length) % all.length].tab;
    this.chosen = { tab, at: Date.now() };
    this.touch(tab);
  },

  // A wheel's turn over the media module or its popup: down the next source,
  // up the one before; once per notch (a trackpad's flick is one step).
  wheel(e) {
    const now = performance.now(), d = e.deltaY || e.deltaX;
    if (Math.abs(d) < 1 || now - (this.wheeled ?? 0) < 220) return;
    this.wheeled = now;
    this.cycle(d > 0 ? 1 : -1);
  },

  soon(ms = 0) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => window.dispatchEvent(new CustomEvent("ZenithMedia")), ms);
    if (ms) setTimeout(() => window.dispatchEvent(new CustomEvent("ZenithMedia")), 0);
  },
};

/* --- Media art: the cover of what's playing, behind its media card -------
   Most music and video sites give the browser cover art (Media Session
   metadata); Firefox uses it for the system's media controls. Zen's media
   cards at the foot of the sidebar show only the title and buttons, so the
   art is read from the playing tab and set as --zth-media-art on its card,
   with its average colour as --zth-media-tint. Cards don't say which tab
   they belong to, so a card is matched by the title and artist it shows.
   The image is fetched without cookies and shown from a local copy. */
const MediaArt = {
  PREF: "zenith.plus.media-art",
  copies: new Map(), // art address -> Promise<{ url, tint }>

  init() {
    window.ZenithMediaArt = this; // the Dash's media card: copy(src)
    const bar = document.getElementById("zen-media-controls-toolbar");
    if (!bar) return;
    const schedule = () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.update(bar), 250);
    };
    const mo = new MutationObserver(schedule);
    mo.observe(bar, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["value"] });
    Services.prefs.addObserver(this.PREF, schedule);
    onUnload(() => {
      mo.disconnect();
      Services.prefs.removeObserver(this.PREF, schedule);
      for (const copy of this.copies.values()) copy.then(c => c && URL.revokeObjectURL(c.url));
    });
    schedule();
  },

  async update(bar) {
    const on = Services.prefs.getBoolPref(this.PREF, true);
    for (const card of bar.querySelectorAll(".zen-media-card")) {
      // (In another space the card can't always be matched to its tab: the
      // art it had for the same title stays.)
      const title = this.text(card, ".zen-media-title");
      let src = on ? this.artFor(card) : null;
      if (on && !src && title && this.lastArt?.title === title) src = this.lastArt.src;
      if (src) this.lastArt = { title, src };
      if (src === card.zenithArtSrc) continue;
      card.zenithArtSrc = src;
      const copy = src ? await this.copy(src) : null;
      if (card.zenithArtSrc !== src) continue; // changed while loading
      if (copy) {
        card.style.setProperty("--zth-media-art", `url("${copy.url}")`);
        if (copy.tint) card.style.setProperty("--zth-media-tint", copy.tint);
        card.setAttribute("zenith-art", "true");
      } else {
        card.removeAttribute("zenith-art");
        card.style.removeProperty("--zth-media-art");
        card.style.removeProperty("--zth-media-tint");
      }
    }
  },

  text(card, cls) {
    const label = card.querySelector(cls);
    return (label?.value || label?.textContent || "").trim();
  },

  // The biggest artwork of the playing tab whose title and artist the card shows.
  artFor(card) {
    const title = this.text(card, ".zen-media-title");
    const artist = this.text(card, ".zen-media-artist");
    if (!title) return null;
    const area = a => a.sizes?.split(/\s+/).map(s => s.split("x").reduce((x, y) => x * y, 1)).reduce((x, y) => Math.max(x, y), 0) || 0;
    for (const tab of gBrowser.tabs) {
      const controller = tab.linkedBrowser?.browsingContext?.mediaController;
      if (!controller?.isActive) continue;
      let meta;
      try {
        meta = controller.getMetadata();
      } catch {
        continue; // no metadata
      }
      if (meta.title !== title || (artist && meta.artist !== artist)) continue;
      const art = [...(meta.artwork ?? [])].filter(a => /^(https?|data|blob):/.test(a.src ?? "")).sort((a, b) => area(b) - area(a))[0];
      return art?.src ?? null;
    }
    return null;
  },

  copy(src) {
    if (!this.copies.has(src)) {
      this.copies.set(src, (async () => {
        try {
          const res = await fetch(src, { credentials: "omit" });
          if (!res.ok) return null;
          const blob = await res.blob();
          if (!blob.type.startsWith("image/")) return null;
          const url = URL.createObjectURL(blob);
          return { url, tint: await this.tint(url) };
        } catch (e) {
          console.warn("[Zenith] media art", e);
          return null;
        }
      })());
    }
    return this.copies.get(src);
  },

  // The image's average colour (ignoring transparent pixels).
  tint(url) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = el("canvas");
          canvas.width = canvas.height = 6;
          const g = canvas.getContext("2d");
          g.drawImage(img, 0, 0, 6, 6);
          const d = g.getImageData(0, 0, 6, 6).data;
          let r = 0, gr = 0, b = 0, n = 0;
          for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 128) continue;
            r += d[i];
            gr += d[i + 1];
            b += d[i + 2];
            n++;
          }
          resolve(n ? `rgb(${Math.round(r / n)} ${Math.round(gr / n)} ${Math.round(b / n)})` : null);
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  },
};

/* --- Zenith check: Plus needs Zenith Core --------------------------------
   Plus leans on Core's colours, sizes and glass. With Core missing or
   switched off it would just look broken, so it says so once instead (an
   idea from Natsumi, which checks that its styles loaded). */
function notice({ title, body, actions = [], ms = 12000 }) {
  let stack = document.getElementById("zenith-toasts");
  if (!stack) {
    stack = el("div", { id: "zenith-toasts" });
    (document.getElementById("zen-main-app-wrapper") ?? document.body).append(stack);
  }
  const card = el("div", { class: "zenith-toast zenith-ai-notice" });
  const head = el("div", { class: "zenith-toast-title" });
  const text = el("div", { class: "zenith-toast-body" });
  head.textContent = title;
  text.textContent = body;
  card.append(head, text);
  const close = () => card.remove();
  if (actions.length) {
    const row = el("div", { class: "zenith-toast-actions" });
    for (const a of actions) {
      const b = el("button", { class: "zenith-toast-button" });
      b.textContent = a.label;
      b.addEventListener("click", e => {
        e.stopPropagation();
        close();
        a.run();
      });
      row.append(b);
    }
    card.append(row);
  }
  card.addEventListener("click", close);
  let timer = setTimeout(close, ms);
  card.addEventListener("mouseenter", () => clearTimeout(timer));
  card.addEventListener("mouseleave", () => (timer = setTimeout(close, 4000)));
  stack.append(card);
  return card;
}

function toast(title, body) {
  let stack = document.getElementById("zenith-toasts");
  if (!stack) {
    stack = el("div", { id: "zenith-toasts" });
    (document.getElementById("zen-main-app-wrapper") ?? document.body).append(stack);
  }
  const card = el("div", { class: "zenith-toast" });
  const head = el("div", { class: "zenith-toast-title" });
  const text = el("div", { class: "zenith-toast-body" });
  head.textContent = title;
  text.textContent = body;
  card.append(head, text);
  card.addEventListener("click", () => card.remove());
  stack.append(card);
}

function checkCore() {
  // Mod styles arrive a moment after the window opens.
  setTimeout(() => {
    if (getComputedStyle(root).getPropertyValue("--zth-ink").trim()) return;
    if (Services.wm.getMostRecentWindow("navigator:browser") !== window) return;
    toast("Zenith Plus needs Zenith Core", "Zenith Core is missing or switched off. Install it, or switch it on in Settings › Sine Mods.");
  }, 6000);
}

/* --- Live settings: each dropdown straight onto the settings element -----
   Zen and Sine hand each mod's dropdown settings to the CSS as attributes on
   a hidden element (#theme-Zenith-Core and so on, or #theme-Zenith for the
   one Sine mod), but only when they build it; Sine refreshes it only when
   its own settings page changes something. Zenith's settings page changes
   the preferences directly, so this copies every change onto that element
   at once, whichever of them is in charge. */
// --- dropdowns: generated by tools/build_prefs.py ---
const DROPDOWNS = {
 "zenith.core.density": "Zenith Core",
 "zenith.core.scale": "Zenith Core",
 "zenith.core.accent": "Zenith Core",
 "zenith.core.corners": "Zenith Core",
 "zenith.core.pills": "Zenith Core",
 "zenith.core.glass": "Zenith Core",
 "zenith.core.glass-edge": "Zenith Core",
 "zenith.core.window-transparency": "Zenith Core",
 "zenith.core.floating-sidebar": "Zenith Core",
 "zenith.core.page": "Zenith Core",
 "zenith.edges.preset": "Zenith Edges",
 "zenith.edges.thickness": "Zenith Edges",
 "zenith.edges.load": "Zenith Edges",
 "zenith.edges.download": "Zenith Edges",
 "zenith.edges.container": "Zenith Edges",
 "zenith.edges.container-style": "Zenith Edges",
 "zenith.edges.sharing": "Zenith Edges",
 "zenith.edges.private": "Zenith Edges",
 "zenith.edges.private-colour": "Zenith Edges",
 "zenith.edges.unfocused": "Zenith Edges",
 "zenith.edges.muted": "Zenith Edges",
 "zenith.edges.insecure": "Zenith Edges",
 "zenith.edges.focus-border": "Zenith Edges",
 "zenith.tabs.preset": "Zenith Tabs",
 "zenith.tabs.reveal": "Zenith Tabs",
 "zenith.tabs.close-hover": "Zenith Tabs",
 "zenith.tabs.unloaded": "Zenith Tabs",
 "zenith.tabs.attention": "Zenith Tabs",
 "zenith.tabs.pin-mark": "Zenith Tabs",
 "zenith.tabs.folder-activity": "Zenith Tabs",
 "zenith.tabs.container": "Zenith Tabs",
 "zenith.tabs.split-vertical": "Zenith Tabs",
 "zenith.tabs.audio-wave": "Zenith Tabs",
 "zenith.tabs.mini-player": "Zenith Tabs",
 "zenith.tabs.reveal-delay": "Zenith Tabs",
 "zenith.tabs.hover-mute": "Zenith Tabs",
 "zenith.tabs.pinned-drift": "Zenith Tabs",
 "zenith.tabs.numbers": "Zenith Tabs",
 "zenith.tabs.lowercase": "Zenith Tabs",
 "zenith.tabs.badge-only": "Zenith Tabs",
 "zenith.urlbar.preset": "Zenith URL bar",
 "zenith.urlbar.results": "Zenith URL bar",
 "zenith.urlbar.mono": "Zenith URL bar",
 "zenith.panels.preset": "Zenith Panels",
 "zenith.panels.findbar": "Zenith Panels",
 "zenith.panels.history": "Zenith Panels",
 "zenith.panels.pip": "Zenith Panels",
 "zenith.panels.status-delay": "Zenith Panels",
 "zenith.panels.glance": "Zenith Panels",
 "zenith.panels.split": "Zenith Panels",
 "zenith.panels.gap": "Zenith Panels",
 "zenith.panels.tile-focus": "Zenith Panels",
 "zenith.panels.tile-dim": "Zenith Panels",
 "zenith.panels.notifications": "Zenith Panels",
 "zenith.panels.compact-menus": "Zenith Panels",
 "zenith.panels.menu-icons": "Zenith Panels",
 "zenith.panels.tab-preview": "Zenith Panels",
 "zenith.motion.preset": "Zenith Motion",
 "zenith.motion.reduced": "Zenith Motion",
 "zenith.motion.easing": "Zenith Motion",
 "zenith.motion.speed": "Zenith Motion",
 "zenith.motion.tab-switch": "Zenith Motion",
 "zenith.motion.swipe": "Zenith Motion",
 "zenith.motion.swipe-round": "Zenith Motion"
};
// --- end of generated dropdowns ---
const LiveSettings = {
  host(mod) {
    return document.getElementById("theme-Zenith") ?? document.getElementById(`theme-${mod.replace(/\s/g, "-")}`);
  },

  apply(prop) {
    const host = this.host(DROPDOWNS[prop]);
    if (!host) return;
    const value = Services.prefs.getStringPref(prop, "");
    const attr = prop.replaceAll(".", "-");
    if (host.getAttribute(attr) !== value) host.setAttribute(attr, value);
    this.size(prop);
  },

  // A size, any on its slider and not only the listed ones, as a variable
  // too: --zth-px-panels-gap (zenith.panels.gap).
  size(prop) {
    const value = Services.prefs.getStringPref(prop, ""), name = `--zth-px-${prop.slice(7).replaceAll(".", "-")}`;
    if (/^\d+$/.test(value)) document.documentElement.style.setProperty(name, `${value}px`);
    else document.documentElement.style.removeProperty(name);
  },

  init() {
    const observer = (_, __, prop) => {
      if (Object.hasOwn(DROPDOWNS, prop)) this.apply(prop);
    };
    for (const prop of Object.keys(DROPDOWNS)) this.size(prop);
    Services.prefs.addObserver("zenith.", observer);
    onUnload(() => Services.prefs.removeObserver("zenith.", observer));
  },
};

/* --- Settings housekeeping ----------------------------------------------- */

// Real progress on the edges: Zenith's own CSS sweeps step aside for the
// live edges while this attribute is set (whenever Plus runs).
function watchRealProgress() {
  root.setAttribute("zenith-real-progress", "true");
}

// Settings that moved from Zenith to Zenith Plus in 0.6.0 (once per profile).
function migrateSettings() {
  const DONE = "zenith.internal.migrated-0.6";
  if (Services.prefs.getBoolPref(DONE, false)) return;
  const str = name => Services.prefs.getStringPref(name, "");
  if (str("zenith.motion.reduced") === "all") Services.prefs.setStringPref("zenith.motion.reduced", "");
  if (str("zenith.edges.minimap") === "off") Services.prefs.setBoolPref("zenith.plus.minimap", false);
  if (str("zenith.panels.zoom-pill") === "off") Services.prefs.setBoolPref("zenith.plus.zoom-pill", false);
  Services.prefs.setBoolPref(DONE, true);
}

// 0.8.0: the "Glass edge shine" tick box became "Glass edge" (None, Shine,
// Liquid); a ticked box becomes Shine.
function migrateGlassEdge() {
  const OLD = "zenith.core.glass-shine";
  if (!Services.prefs.prefHasUserValue(OLD)) return;
  if (Services.prefs.getBoolPref(OLD, false) && !Services.prefs.getStringPref("zenith.core.glass-edge", "")) {
    Services.prefs.setStringPref("zenith.core.glass-edge", "shine");
  }
  Services.prefs.clearUserPref(OLD);
}

// 0.12.18: the bookmarks panel's place is beside or across from the
// sidebar (which can sit on either side), no longer left or right.
function migrateBookmarksPlace() {
  const PREF = "zenith.plus.bookmarks-place", was = Services.prefs.getStringPref(PREF, "");
  if (was === "right" || was === "left") Services.prefs.setStringPref(PREF, was === "right" ? "far" : "near");
}

// 0.6.3: "Numbered tabs only while holding Ctrl" moved into Zenith Tabs'
// Numbered tabs setting.
function migrateCtrlNumbers() {
  const OLD = "zenith.plus.numbers-on-ctrl";
  if (!Services.prefs.prefHasUserValue(OLD)) return;
  if (Services.prefs.getBoolPref(OLD, false)) Services.prefs.setStringPref("zenith.tabs.numbers", "ctrl");
  Services.prefs.clearUserPref(OLD);
}

/* --- Zenith in Zen's command palette ------------------------------------------
   Zen's address bar runs an action by its name ("Toggle Compact Mode",
   "Open Library"). Zenith's join them as "Zenith: …", so typing "overview"
   or "rice" finds them; the switcher's ":" commands stay. Zen's list is one
   module for every window: added once, each action run in the window it was
   picked in (and offered only where that window has it). */
const PaletteActions = {
  ICON: name => `chrome://browser/skin/zen-icons/${name}.svg`,

  // label · icon · what it needs in the window · what it does there
  LIST: [
    ["Overview: every tab as a picture", "grid-2x2", w => w.ZenithOverview, w => w.ZenithOverview.toggle()],
    ["Looks: the rice picker", "palette", w => w.ZenithShell, w => w.ZenithShell.keys.run("rice")],
    ["The Dash", "sliders", w => w.ZenithShell, w => w.ZenithShell.keys.run("dash")],
    ["Launcher", "rocket", w => w.ZenithSwitcher, w => w.ZenithShell?.keys.run("launcher")],
    ["Switcher", "squares", w => w.document.getElementById("zenith-switcher-command"), w => w.document.getElementById("zenith-switcher-command").doCommand()],
    ["Tab manager", "tab", w => w.ZenithTabs, w => w.ZenithTabs.show()],
    ["Bookmarks", "bookmark", w => w.document.getElementById("zenith-bookmarks-toggle"), w => w.document.getElementById("zenith-bookmarks-toggle").doCommand()],
    ["Cookies", "cookies-fill", w => w.document.getElementById("zenith-cookies-command"), w => w.document.getElementById("zenith-cookies-command").doCommand()],
    ["Fetch: your setup at a glance", "terminal", w => w.ZenithFetch, w => w.ZenithFetch.open()],
    ["Focus mode", "eye", w => w.ZenithFocus, w => w.ZenithFocus.toggle()],
    ["Settings over the page", "settings", w => w.ZenithLive, w => w.ZenithLive.toggle()],
    ["Next layout", "layers", w => w.ZenithLayouts, w => w.ZenithLayouts.cycle()],
    ["Layout: Dwindle", "split", w => w.ZenithLayouts, w => w.ZenithLayouts.set("dwindle")],
    ["Layout: Master and stack", "split", w => w.ZenithLayouts, w => w.ZenithLayouts.set("master")],
    ["Layout: Scroller", "split", w => w.ZenithLayouts, w => w.ZenithLayouts.set("scroller")],
    ["Layout: Monocle", "split", w => w.ZenithLayouts, w => w.ZenithLayouts.set("monocle")],
    ["Link hints", "link", w => w.ZenithShell, w => w.ZenithShell.keys.run("hints")],
    ["Scratchpad", "inbox", w => w.ZenithShell, w => w.ZenithShell.keys.run("scratchpad")],
    ["Float this tab", "popup", w => w.document.getElementById("zenith-float-command"), w => w.document.getElementById("zenith-float-command").doCommand()],
    ["Put this tab to sleep", "bed", w => w.ZenithShell, w => w.ZenithShell.keys.run("sleep")],
    ["Put the space's other tabs to sleep", "bed", w => w.ZenithShell, w => w.ZenithShell.keys.run("sleep-others")],
    ["Pages dark or light", "moon", w => w.ZenithAppearance, w => w.ZenithAppearance.toggle()],
    ["Keys", "key", w => w.ZenithShell, w => w.ZenithShell.keys.run("keys")],
    ["Read zenith.conf again", "reload", w => w.ZenithRice, w => w.ZenithRice.reload(true)],
    ["Help", "help", w => w.ZenithHelp, w => w.ZenithHelp.open()],
  ],

  init() {
    let actions;
    try {
      ({ globalActions: actions } = ChromeUtils.importESModule("resource:///modules/ZenUBGlobalActions.sys.mjs"));
    } catch {
      return;
    }
    if (!Array.isArray(actions) || actions.some(a => a.commandId?.startsWith("zenith:"))) return;
    for (const [label, icon, has, run] of this.LIST) {
      const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      actions.push({
        l10nId: `zenith-action-${id}`,
        commandId: `zenith:${id}`,
        label: `Zenith: ${label}`,
        icon: this.ICON(icon),
        extraPayload: {},
        isAvailable: w => {
          try {
            return !!has(w);
          } catch {
            return false;
          }
        },
        command: w => {
          try {
            run(w);
          } catch (e) {
            console.error(`[Zenith] the command palette: ${label}`, e);
          }
        },
      });
    }
  },
};

start("first page sooner", () => WarmStart.init(), true);
start("settings", () => {
  migrateSettings();
  migrateCtrlNumbers();
  migrateGlassEdge();
  migrateBookmarksPlace();
  watchRealProgress();
}, true);
start("dock", () => Dock.init(), true);
start("motion bridge", () => MotionBridge.init(), true);
start("window state", () => WindowState.init(), true);
start("sidebar hover", () => SidebarHover.init());
start("delete downloads", () => DownloadDelete.init());
start("link hints", () => LinkHints.init(), true);
start("start page", () => StartPage.init(), true);
start("help page", () => HelpPage.init());
start("fetch page", () => FetchPage.init());
start("picture-in-picture", () => PiPWindows.init());
start("float a tab", () => FloatTab.init(), true);
start("keys in about:keyboard", () => ZenithKeys.init());
start("zenith in the command palette", () => PaletteActions.init());
start("window paint", () => WindowPaint.init(), true);
start("ctrl hold", () => CtrlHold.init());
start("load edge", () => LoadEdge.init());
start("not-secure hint", () => InsecureHint.init());
start("download edge", () => DownloadEdge.init().catch(e => console.error("[Zenith] download edge", e)));
start("minimap", () => Minimap.init());
start("page accent", () => PageAccent.init());
start("zoom pills", () => ZoomPills.init());
start("media hub", () => MediaHub.init());
start("media art", () => MediaArt.init());
start("window material", () => WindowMaterial.init(), true);
start("live settings", () => LiveSettings.init());
start("glass light", () => GlassLight.init());
start("wallpaper", () => Wallpaper.init(), true);
start("see-through pages", () => SeeThroughPages.init(), true);
start("scroll feel", () => ScrollFeel.init(), true);
start("focus mode", () => FocusMode.init(), true);
start("workspace dots", () => Spaces.init());
start("more menus", () => MoreMenus.init());
start("key switch flash", () => KeySwitchFlash.init());
start("ready pulse", () => ReadyPulse.init());
start("sidebar width", () => SidebarWidth.init(), true);
start("ctrl+tab order", () => CtrlTabOrder.init(), true);
start("split solo", () => SplitSolo.init(), true);
start("new tab below", () => NewTabBelow.init(), true);
start("where a new tab opens", () => NewTabPlace.init(), true);
start("tiles come back", () => TileRestore.init());
start("glance buttons", () => GlanceButtons.init());
start("shell keys", () => ShellKeys.init(), true);
start("shell tiles", () => Tiler.init(), true);
start("shell layouts", () => Layouts.init());
start("shell tabs", () => ShellTabs.init());
start("overview", () => OverviewLoader.init());
start("rice picker", () => RicePicker.init());
start("rice file", () => RiceLoader.init());
start("ready ahead", () => {
  const ahead = () => {
    BarLoader.page("dash.mjs").then(u => import(u)).then(m => (DashLoader.mod ??= m)).catch(() => {});
    window.requestIdleCallback(() => window.ZenithLive && !window.ZenithLive.host && window.ZenithLive.build?.(), { timeout: 20000 });
  };
  setTimeout(() => window.requestIdleCallback(ahead, { timeout: 15000 }), 6000);
});
start("shell spaces", () => ShellSpaces.init());
start("shell mouse", () => ShellMouse.init());
start("split handles", () => SplitFeel.init());
start("link clicks", () => LinkClicks.init());
start("palettes", () => Palettes.init(), true);
start("site appearance", () => SiteAppearance.init(), true);
start("sidebar text", () => InkContrast.init());
start("bar", () => BarLoader.init(), true);
start("sidebar", () => SidebarMode.init(), true);
start("groups that don't pin", () => UnpinnedGroups.init(), true);
start("bookmarks bar", () => BookmarksBar.init(), true);
start("colours from an image", () => ImageColours.init());
start("extensions per space", () => SpaceExtensions.init(), true);
start("extension copies", () => ExtensionCopies.init(), true);
start("split view reordering", () => SplitReorder.init());
start("cookies", () => Cookies.init(), true);
start("links from other apps", () => ExternalLinks.init(), true);
start("blend with the page", () => PageBlend.init());
start("notices on top", noticesOnTop, true);
start("core check", checkCore);
