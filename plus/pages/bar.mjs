// SPDX-License-Identifier: GPL-3.0-or-later
// Zenith Shell's bar (Settings › Bar): a status bar across the top or the
// bottom of the window, as polybar and waybar are, instead of browser chrome.
// Imported by zenith-plus.uc.mjs (BarLoader) only while the bar is on, into
// the window that shows it.
//
// Performance first (DESIGN.md, "Zenith Shell", the contract):
//   - one timer for the whole bar, on wall-clock boundaries: the clock wakes
//     once a minute (once a second only if its format shows seconds, or
//     while a timer runs); nothing runs while the window is hidden or
//     minimised, and everything catches up as it comes back;
//   - the rest is events: spaces, tabs, media, downloads, timers;
//   - text is written only when it changes, and nothing reads layout (the
//     taskbar learns its width from a ResizeObserver);
//   - each module is boxed off (contain), so a ticking clock restyles one
//     node, never the bar.

import { Popup, Weather, System, Trackers, bytes, timersCard, downloadsCard, trackersCard, appearanceCard, tabsCard, powerCard, barMenu, previewCard, layoutCard, paused, timeLeft } from "./shell-ui.mjs";
import { SCHEMA, Bars, BAR_KEYS, EDGES, value } from "./looks.mjs";

const P = Services.prefs;
const HTML = "http://www.w3.org/1999/xhtml";

function node(tag, attrs = {}, text = "") {
  const n = document.createElementNS(HTML, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text) n.textContent = text;
  return n;
}

// Text only when it differs (no read of the page's layout: the last value is kept).
function put(n, text) {
  if (n.zbText === text) return;
  n.zbText = text;
  n.textContent = text;
}

// A setting as it is (looks.mjs: its value, else its default); `def` only
// for the few that aren't settings on the page.
const pref = (name, def = "") => (SCHEMA[name] ? String(value(name)) : P.getStringPref(name, "") || def);
// One bar's own (or the bars' shared) value.
const mine = (edge, key) => Bars.value(edge, key);
const KEPT = "zenith.internal.bar.compact-before"; // compact mode as it was before tabs left the sidebar
const bool = (name, def) => P.getBoolPref(name, def);

/* --- One timer ------------------------------------------------------------- */
const Tick = {
  subs: new Set(),

  // fn runs each time a new `every`-second slot of the clock starts.
  add(every, fn) {
    const sub = { every, fn, slot: -1 };
    this.subs.add(sub);
    this.plan();
    return () => {
      this.subs.delete(sub);
      this.plan();
    };
  },

  plan() {
    clearTimeout(this.timer);
    if (!this.subs.size || document.hidden) return;
    const ms = Math.min(...[...this.subs].map(s => s.every)) * 1000;
    this.timer = setTimeout(() => this.run(), ms - (Date.now() % ms) + 15);
  },

  run(all = false) {
    const now = Date.now() / 1000;
    for (const s of this.subs) {
      const slot = Math.floor(now / s.every);
      if (!all && slot === s.slot) continue;
      s.slot = slot;
      try {
        s.fn();
      } catch (e) {
        console.error("[Zenith] bar", e);
      }
    }
    this.plan();
  },

  init() {
    this.onVisible = () => (document.hidden ? clearTimeout(this.timer) : this.run(true));
    document.addEventListener("visibilitychange", this.onVisible);
  },

  stop() {
    clearTimeout(this.timer);
    this.subs.clear();
    document.removeEventListener("visibilitychange", this.onVisible);
  },
};

// Things to undo as the bar goes.
const Undo = {
  list: [],
  add(fn) {
    this.list.push(fn);
  },
  on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    this.add(() => target.removeEventListener(type, fn, opts));
  },
  pref(name, fn) {
    P.addObserver(name, fn);
    this.add(() => P.removeObserver(name, fn));
  },
  run() {
    for (const fn of this.list.splice(0).reverse()) {
      try {
        fn();
      } catch (e) {
        console.error("[Zenith] bar", e);
      }
    }
  },
};

// Once per frame at most, however many events ask.
function soon(fn) {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      fn();
    });
  };
}

/* --- Icons: Zenith's own (drawn by CSS), Nerd Font glyphs, or text ------------ */
const GLYPHS = {
  nerd: { power: "\uf011", tabs: "\uf2d2", launcher: "\uf00a", play: "\uf04b", pause: "\uf04c", download: "\uf019", done: "\uf00c", timer: "\uf252", tray: "\uf12e", clock: "\uf017",
          sun: "\uf185", partly: "\uf6c4", cloud: "\uf0c2", fog: "\uf75f", rain: "\uf73d", snow: "\uf2dc", storm: "\uf0e7",
          moon: "\uf186", shield: "\uf132", memory: "\uf2db", prev: "\uf048", next: "\uf051",
          dwindle: "\uf009", master: "\uf0db", scroller: "\uf0c9", monocle: "\uf2d0", overview: "\uf00a" },
  text: { power: "⏻", tabs: "▤", launcher: "≡", play: "▶", pause: "⏸", download: "↓", done: "✓", timer: "⧗", tray: "+", clock: "",
          sun: "☀", partly: "⛅", cloud: "☁", fog: "≋", rain: "☂", snow: "❄", storm: "ϟ", moon: "☾", shield: "⛨", memory: "▦", prev: "⏮", next: "⏭",
          dwindle: "◰", master: "◧", scroller: "▥", monocle: "□", overview: "⊞" },
};

function icon(name) {
  const look = mine(Bar.building ?? "top", "icons");
  if (look === "svg") return node("span", { class: "zb-i", icon: name, "aria-hidden": "true" });
  const glyph = GLYPHS[look]?.[name] ?? "";
  return glyph ? node("span", { class: "zb-g", "aria-hidden": "true" }, glyph) : node("span", { hidden: "true" });
}

function setIcon(span, name) {
  if (span.classList.contains("zb-i")) span.setAttribute("icon", name);
  else put(span, GLYPHS[mine(span.closest?.(".zenith-bar")?.getAttribute("edge") ?? "top", "icons")]?.[name] ?? "");
}

// A module whose text ticks keeps the width it has (measured once, as its
// format changes, not each tick), so a tick lays out that module only.
function fixWidth(m) {
  m.style.width = m.style.height = "";
  m.style.contain = "";
  const r = m.getBoundingClientRect();
  if (!r.width) return;
  m.style.width = `${Math.ceil(r.width)}px`;
  if (m.closest(".zenith-bar[vertical]")) m.style.height = `${Math.ceil(r.height)}px`;
  m.style.contain = "strict";
  m.setAttribute("fixed", "true");
}

function mod(id, tag = "div") {
  return node(tag, { class: "zb-mod", mod: id, ...(tag === "button" ? { type: "button" } : {}) });
}

// A module's name, shown on a side bar with titles (Bars › Small modules on
// a wide side bar: each a row with its name); its value, if it has one, at
// the row's end.
function label(text) {
  return node("span", { class: "zb-label" }, text);
}

/* --- The modules ----------------------------------------------------------- */

// The switcher (Alt+W), as a launcher button.
function launcher(box) {
  const b = mod("launcher", "button");
  b.title = "Switcher (Alt+W)";
  b.append(icon("launcher"), label("Switcher"));
  b.addEventListener("click", () => window.ZenithSwitcher?.toggle?.());
  box.append(b);
}

// Spaces as workspaces: the one you're in, the ones with tabs, and one
// asking for attention (a tab in it is); a click goes there, the wheel walks them.
function spaces(box) {
  const W = window.gZenWorkspaces;
  if (!W) return;
  const wrap = mod("spaces");
  box.append(wrap);
  const KANJI = "一二三四五六七八九十";
  const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
  let ids = "";
  const draw = soon(() => {
    const list = W.getWorkspaces?.() ?? [], look = pref("zenith.bar.spaces", "numbers"), active = W.activeWorkspace;
    const key = list.map(s => `${s.uuid}:${s.name}:${s.icon}`).join("|") + look;
    if (key !== ids) {
      ids = key;
      wrap.setAttribute("look", look);
      wrap.replaceChildren(...list.map((s, i) => {
        const b = node("button", { type: "button", class: "zb-space", title: s.name || `Space ${i + 1}` });
        b.zbSpace = s.uuid;
        const label = look === "names" ? s.name || `${i + 1}` : look === "kanji" ? KANJI[i] ?? `${i + 1}`
                    : look === "roman" ? ROMAN[i] ?? `${i + 1}` : look === "dots" ? "" : look === "icons" ? "" : `${i + 1}`;
        if (look === "icons" && s.icon) {
          if (/^(chrome|data|moz-|https?|resource|page-icon):/.test(s.icon)) b.append(node("img", { src: s.icon, alt: "" }));
          else b.textContent = s.icon;
        } else b.textContent = label || (look === "icons" ? `${i + 1}` : "");
        return b;
      }));
    }
    const busy = new Map(), loud = new Set();
    for (const t of gBrowser.tabs) {
      const id = t.getAttribute("zen-workspace-id");
      if (!id || t.hasAttribute("zen-empty-tab")) continue;
      busy.set(id, true);
      if (t.hasAttribute("attention")) loud.add(id); // (a dialog waiting; a changed title is no alarm)
    }
    for (const b of wrap.children) {
      b.toggleAttribute("current", b.zbSpace === active);
      b.toggleAttribute("busy", busy.has(b.zbSpace));
      b.toggleAttribute("urgent", loud.has(b.zbSpace) && b.zbSpace !== active);
    }
  });
  wrap.addEventListener("click", e => {
    const id = e.target.closest(".zb-space")?.zbSpace;
    if (id && id !== W.activeWorkspace) W.changeWorkspaceWithID(id);
  });
  let sum = 0, at = 0;
  wrap.addEventListener("wheel", e => {
    const now = performance.now();
    if (now - at > 400) sum = 0;
    at = now;
    sum += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    if (Math.abs(sum) < 40) return;
    W.changeWorkspaceShortcut?.(sum > 0 ? 1 : -1);
    sum = 0;
  }, { passive: true });
  W.addChangeListeners?.(draw);
  Undo.add(() => W.removeChangeListeners?.(draw));
  for (const t of ["ZenWorkspaceDataChanged", "ZenWorkspacesUIUpdate"]) Undo.on(window, t, draw);
  for (const t of ["TabOpen", "TabClose", "TabSelect"]) Undo.on(gBrowser.tabContainer, t, draw);
  Undo.on(gBrowser.tabContainer, "TabAttrModified", e => {
    if (e.detail?.changed?.includes("attention")) draw();
  });
  Undo.pref("zenith.bar.spaces", draw);
  draw();
}

// The binding mode (resize, passthrough), as i3bar shows it.
function modeSlot(box) {
  const m = mod("mode");
  m.hidden = true;
  box.append(m);
  Bar.modeNodes.push(m);
}

// The tab you're on: its title, or the site and its title.
function title(box) {
  const m = mod("title"), text = node("span", { class: "zb-title-text" });
  m.append(text);
  box.append(m);
  const draw = soon(() => {
    const t = gBrowser.selectedTab, look = pref("zenith.bar.title", "title");
    let host = "";
    try {
      host = gBrowser.currentURI?.host?.replace(/^www\./, "") ?? "";
    } catch {}
    put(text, look === "site" && host ? `${host} · ${t.label}` : t.label);
    m.title = t.label;
  });
  Undo.on(gBrowser.tabContainer, "TabSelect", draw);
  Undo.on(gBrowser.tabContainer, "TabAttrModified", e => {
    if (e.target === gBrowser.selectedTab && e.detail?.changed?.includes("label")) draw();
  });
  Undo.pref("zenith.bar.title", draw);
  draw();
}

// Tabs in the bar (Bars › Tabs: in the bar), as waybar's taskbar: this
// space's tabs as icons, and titles as the look and the room allow.
// The tabs the sidebar shows for this space, in its order: essentials,
// pinned tabs, then the others (those in folders too, open or closed).
function sidebarTabs() {
  return window.ZenithSpaceTabs.tabs();
}

// The tab you're on as the sidebar marks it: a Glance's tab is its parent's
// (Zen puts it inside the tab it was opened from; both have its glance-id).
function here() {
  const t = gBrowser.selectedTab;
  if (!t?.hasAttribute("zen-glance-tab")) return t;
  const id = t.getAttribute("glance-id");
  return t.parentElement?.closest(".tabbrowser-tab") ?? gBrowser.tabs.find(x => x !== t && id && x.getAttribute("glance-id") === id) ?? t;
}

// The Glances open now, by their id (worked out once for a whole redraw).
let glanceIds = null;
function glances() {
  if (!glanceIds) {
    glanceIds = new Map(gBrowser.tabs.filter(x => x.hasAttribute("zen-glance-tab")).map(x => [x.getAttribute("glance-id"), x]));
    queueMicrotask(() => (glanceIds = null));
  }
  return glanceIds;
}

// Firefox's own kind of tab drag: the sidebar, another window and Zen's
// split take it as they take one dragged from the sidebar.
const TAB_DRAG = "application/x-moz-tabbrowser-tab";

function tasks(box) {
  const m = mod("tasks"), more = mod("tasks-more", "button"), count = node("span");
  more.append(icon("tabs"), count);
  more.hidden = true;
  more.title = "Every tab of this space";
  more.addEventListener("click", () => Popup.open(more, tabsCard, { kind: "tabs" }));
  box.append(m, more);
  const bar = box.closest(".zenith-bar"), vertical = !!bar?.hasAttribute("vertical");
  const rail = () => vertical && pref("zenith.bar.side-width", "rail") === "rail";
  const items = new Map(); // tab → button
  // "+12" at either end of a window of tabs (Bars › Tabs when they don't fit).
  const edge = side => {
    const b = node("button", { type: "button", class: "zb-task zb-task-more", side });
    b.addEventListener("click", e => {
      e.stopPropagation();
      Popup.open(b, tabsCard, { kind: "tabs" });
    });
    return b;
  };
  const before = edge("before"), after = edge("after");
  // How much room a tab takes in each look (a side bar's rows: their height).
  const SIZE = vertical ? { icons: 38, current: 38, titles: 38, numbers: 38 } : { icons: 33, current: 33, titles: 163, numbers: 31 };
  let room = 0, start = 0, selected = null, scrolled = false;
  const button = t => {
    let b = items.get(t);
    if (!b) {
      b = node("button", { type: "button", class: "zb-task", draggable: "true" });
      b.zbTab = t;
      b.append(node("img", { alt: "" }), node("span", { class: "zb-task-label" }), node("span", { class: "zb-task-n" }), node("span", { class: "zb-task-mark", "aria-hidden": "true" }),
               node("img", { class: "zb-task-over", alt: "", "aria-hidden": "true" }));
      items.set(t, b);
    }
    return b;
  };
  const paint = (b, t, i) => {
    const img = b.firstChild, src = t.getAttribute("image") || "";
    if (img.getAttribute("src") !== src) {
      if (src) img.setAttribute("src", src);
      else img.removeAttribute("src");
    }
    put(b.children[1], t.label);
    put(b.children[2], `${i + 1}`);
    b.title = t.label;
    b.toggleAttribute("current", t === here());
    b.toggleAttribute("asleep", t.hasAttribute("pending"));
    b.toggleAttribute("loud", t.hasAttribute("soundplaying") && !t.hasAttribute("muted"));
    b.toggleAttribute("split", !!t.splitView);
    // The sidebar's signals (Bars › Marks on a bar's tabs; docs/reference.md §2).
    const kind = t.hasAttribute("zen-essential") ? "essential" : t.pinned ? "pinned" : "";
    if (kind) b.setAttribute("kind", kind);
    else b.removeAttribute("kind");
    const sound = window.ZenithMedia?.state?.(t) ?? (t.hasAttribute("soundplaying") ? "playing" : null);
    if (sound) b.setAttribute("sound", t.hasAttribute("muted") ? "muted" : sound);
    else b.removeAttribute("sound");
    b.toggleAttribute("attention", t.hasAttribute("attention"));
    b.toggleAttribute("busy", t.hasAttribute("busy"));
    // A Glance or a Peek open on it (Zen keeps a Glance inside its tab;
    // Peek marks its own): marked whether you're on it or not.
    // (Its mark: the icon of the page that's over it, ringed.)
    const gid = !t.hasAttribute("zen-glance-tab") && t.getAttribute("glance-id");
    const glance = gid ? t.querySelector?.(".tabbrowser-tab[zen-glance-tab]") ?? glances().get(gid) : null;
    const peek = t.getAttribute("zenith-peek");
    const over = glance ? "glance" : peek ? "peek" : "";
    const badge = b.querySelector(".zb-task-over"), overSrc = glance ? glance.getAttribute("image") || "" : peek && peek !== "true" ? `page-icon:${peek}` : "";
    if (badge && badge.getAttribute("src") !== overSrc) overSrc ? badge.setAttribute("src", overSrc) : badge.removeAttribute("src");
    if (over) {
      b.setAttribute("over", over);
      b.title += over === "glance" ? ` · a Glance is open on it${glance.label ? `: ${glance.label}` : ""}` : " · a Peek is open on it";
    } else b.removeAttribute("over");
    const folder = t.group && !t.group.hasAttribute?.("split-view-group") ? t.group : null;
    b.zbFolder = folder;
    b.toggleAttribute("folder", !!folder);
    if (folder) b.title = `${t.label} · ${folder.label || "Folder"}${folder.collapsed ? " (folded)" : ""}`;
    const box = [...t.classList].find(c => c.startsWith("identity-color-")) ?? "";
    if (b.zbBox !== box) {
      if (b.zbBox) b.classList.remove(b.zbBox);
      if (box) b.classList.add(box);
      b.zbBox = box;
    }
  };
  const draw = soon(() => {
    if (Bar.gone) return;
    const all = sidebarTabs();
    // (Bars › Only awake tabs: sleeping ones are in the chip's list.)
    const tabs = bool("zenith.bar.tab-awake", false) ? all.filter(t => t === here() || !t.hasAttribute("pending")) : all;
    for (const [t, b] of items) if (!tabs.includes(t)) items.delete(t);
    const crowd = pref("zenith.bar.tab-crowd", "window"), n = tabs.length, cur = Math.max(0, tabs.indexOf(here()));
    const want = pref("zenith.bar.tab-look", "current");
    // The look: yours while they fit; crowded, titles go first.
    let look = want === "fit" ? "titles" : want;
    if (rail()) look = want === "numbers" ? "numbers" : "icons";
    else if (vertical) look = want === "numbers" ? "numbers" : "titles";
    const fits = l => n * SIZE[l] <= room;
    if (!vertical && crowd !== "shrink" && (want === "fit" || crowd === "window") && room) {
      if (look === "titles" && !fits("titles")) look = (n - 1) * SIZE.current + 200 <= room ? "current" : "icons";
      else if (look === "current" && !fits("current")) look = "icons";
    }
    let shown = tabs, hiddenBefore = 0, hiddenAfter = 0;
    if (crowd === "title" && n > parseInt(pref("zenith.bar.tab-crowd-count", "15"), 10)) {
      // Past the count: the tab you're on, with its title, and the chip.
      shown = [tabs[cur]].filter(Boolean);
      look = vertical && rail() ? "icons" : "titles";
    } else if (crowd === "window" && room && !fits(look)) {
      // A window of tabs around the one you're on, "+N" for the rest.
      const each = SIZE[look === "titles" ? "icons" : look] ?? SIZE.icons;
      if (look === "titles") look = "icons";
      const k = Math.max(1, Math.floor((room - 2 * (vertical ? 30 : 40)) / each));
      const centre = pref("zenith.bar.tab-scroll", "nearest") === "centre";
      const moved = selected !== here();
      if (moved) scrolled = false;
      if (!scrolled && (centre || cur < start || cur >= start + k || selected === null)) start = cur - Math.floor(k / 2);
      start = Math.max(0, Math.min(start, n - k));
      shown = tabs.slice(start, start + k);
      hiddenBefore = start;
      hiddenAfter = n - start - shown.length;
    }
    selected = here();
    const nodes = shown.map(t => button(t));
    shown.forEach((t, i) => paint(nodes[i], t, tabs.indexOf(t)));
    // Groups, as the sidebar draws them: the fixed tabs (essentials, pinned)
    // set apart from the rest, a folder's tabs on one shared tile.
    nodes.forEach((b, i) => {
      const prev = nodes[i - 1], next = nodes[i + 1], f = b.zbFolder;
      b.toggleAttribute("fixed-end", !!b.getAttribute("kind") && !!next && !next.getAttribute("kind"));
      b.toggleAttribute("folder-start", !!f && prev?.zbFolder !== f);
      b.toggleAttribute("folder-end", !!f && next?.zbFolder !== f);
    });
    const wide = vertical && !rail();
    put(before, wide ? `+${hiddenBefore} more` : `+${hiddenBefore}`);
    put(after, wide ? `+${hiddenAfter} more` : `+${hiddenAfter}`);
    before.title = `${hiddenBefore} more before`;
    after.title = `${hiddenAfter} more after`;
    const want2 = [...(hiddenBefore ? [before] : []), ...nodes, ...(hiddenAfter ? [after] : [])];
    if (want2.length !== m.children.length || want2.some((x, i) => m.children[i] !== x)) m.replaceChildren(...want2);
    m.setAttribute("look", look);
    m.setAttribute("crowd", crowd);
    // More tabs than room (shrinking or scrolling), sleeping ones left out,
    // or only the one you're on: the chip says how many, and lists them.
    requestAnimationFrame(() => {
      if (Bar.gone) return;
      const over = vertical ? m.scrollHeight > m.clientHeight + 2 : m.scrollWidth > m.clientWidth + 2;
      const missing = all.length - shown.length - hiddenBefore - hiddenAfter;
      more.hidden = !(over || missing > 0);
      put(count, `${all.length}`);
      const b = items.get(here());
      if (b?.isConnected && !scrolled && (b !== m.zbShown || pref("zenith.bar.tab-scroll", "nearest") === "centre")) {
        m.zbShown = b;
        const centre = pref("zenith.bar.tab-scroll", "nearest") === "centre";
        b.scrollIntoView({ block: centre ? "center" : "nearest", inline: centre ? "center" : "nearest" });
      }
    });
  });
  m.addEventListener("click", e => {
    const t = e.target.closest(".zb-task")?.zbTab;
    if (t?.isConnected) gBrowser.selectedTab = t;
  });
  // Dragging a tab, as in the sidebar: along the bar to move it (among the
  // tabs of its kind: essentials, pinned, the rest), onto the sidebar or a
  // page as from there; a tab from the sidebar dropped here moves too.
  m.addEventListener("dragstart", e => {
    const b = e.target.closest?.(".zb-task:not(.zb-task-more)"), t = b?.zbTab;
    if (!t?.isConnected) return;
    clearTimeout(hovering);
    Popup.close();
    const dt = e.dataTransfer;
    dt.mozSetDataAt(TAB_DRAG, t, 0);
    dt.mozSetDataAt("text/x-moz-url", `${t.linkedBrowser?.currentURI?.spec ?? ""}\n${t.label}`, 0);
    dt.mozSetDataAt("text/plain", t.linkedBrowser?.currentURI?.spec ?? "", 0);
    dt.effectAllowed = "copyMove";
    b.setAttribute("dragging", "true");
  });
  m.addEventListener("dragend", e => e.target.closest?.(".zb-task")?.removeAttribute("dragging"));
  const kind = t => (t.hasAttribute("zen-essential") ? "essential" : t.pinned ? "pinned" : "tab");
  // Where a drop would go: before or after the tab under the pointer; onto
  // a tab in a folder or a group (one it isn't in), into that folder or
  // group, beside that tab.
  const spot = e => {
    const t = e.dataTransfer?.mozGetDataAt(TAB_DRAG, 0), b = e.target.closest?.(".zb-task:not(.zb-task-more)");
    if (!t || !b?.zbTab || b.zbTab === t || !gBrowser.tabs.includes(t)) return null; // (this window's)
    const r = b.getBoundingClientRect(), after = vertical ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
    const group = b.zbFolder && t.group !== b.zbFolder && !t.hasAttribute("zen-essential") ? b.zbFolder : null;
    if (!group && kind(b.zbTab) !== kind(t)) return null;
    return { t, b, after, group };
  };
  const unmark = () => m.querySelectorAll("[drop]").forEach(x => x.removeAttribute("drop"));
  m.addEventListener("dragover", e => {
    const s = spot(e);
    unmark();
    if (!s) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    s.b.setAttribute("drop", s.group ? "into" : s.after ? "after" : "before");
  });
  m.addEventListener("dragleave", e => !m.contains(e.relatedTarget) && unmark());
  m.addEventListener("drop", e => {
    const s = spot(e);
    unmark();
    if (!s) return;
    e.preventDefault();
    e.stopPropagation();
    if (s.group) {
      try {
        // (A split's tab, a scroller column too, leaves its split first; a
        // Zen folder holds pinned tabs, as a drop in the sidebar makes it.)
        if (s.t.splitView || window.gZenViewSplitter?._data?.some(d => d.tabs.includes(s.t))) window.gZenViewSplitter.removeTabFromGroup(s.t, undefined, { changeTab: false });
        if ((s.group.isZenFolder || s.group.localName === "zen-folder") && !s.t.pinned) gBrowser.pinTab(s.t);
        if (s.group.addTabs) s.group.addTabs([s.t]);
        else gBrowser.moveTabToGroup(s.t, s.group);
      } catch (err) {
        return console.error("[Zenith] bar: a tab into a group", err);
      }
    }
    if (s.after) gBrowser.moveTabAfter(s.t, s.b.zbTab);
    else gBrowser.moveTabBefore(s.t, s.b.zbTab);
  });
  m.addEventListener("auxclick", e => {
    const t = e.button === 1 && e.target.closest(".zb-task")?.zbTab;
    if (t?.isConnected) gBrowser.removeTab(t, { animate: true });
  });
  m.addEventListener("contextmenu", e => {
    const t = e.target.closest(".zb-task")?.zbTab;
    if (!t?.isConnected) return;
    e.preventDefault();
    e.stopPropagation();
    Popup.close();
    // (The tab's own menu, as if the tab itself were right-clicked there.)
    t.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, buttons: 2,
                                                   screenX: e.screenX, screenY: e.screenY, clientX: e.clientX, clientY: e.clientY }));
  });
  let hovering = null;
  m.addEventListener("mouseover", e => {
    const b = e.target.closest(".zb-task:not(.zb-task-more)");
    if (!b?.zbTab || pref("zenith.bar.tab-preview", "on") === "off") return;
    clearTimeout(hovering);
    hovering = setTimeout(() => {
      if (!b.matches(":hover") || !b.zbTab.isConnected || (Popup.kind === "preview" && Popup.anchor === b)) return;
      if (Popup.node && Popup.kind !== "preview") return;
      Popup.open(b, box => previewCard(box, b.zbTab), { kind: "preview", hover: true });
    }, Popup.kind === "preview" ? 80 : 450);
  });
  m.addEventListener("mouseleave", () => clearTimeout(hovering));
  m.addEventListener("mousedown", () => {
    clearTimeout(hovering);
    if (Popup.kind === "preview") Popup.close();
  });
  Undo.add(() => clearTimeout(hovering));
  // The wheel scrolls the strip, as a browser's tab strip does (a window of
  // tabs moves along), or (Bars › The wheel over tabs) goes to the next tab.
  m.addEventListener("wheel", e => {
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(d) < 1) return;
    if (pref("zenith.bar.tab-wheel", "scroll") === "switch") return gBrowser.tabContainer.advanceSelectedTab(d > 0 ? 1 : -1, true);
    if (before.isConnected || after.isConnected) {
      start += d > 0 ? 1 : -1;
      scrolled = true;
      return void draw();
    }
    scrolled = true;
    const px = d * (e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 200 : 1);
    if (vertical) m.scrollTop += px;
    else m.scrollLeft += px;
  }, { passive: true });
  const align = () => m.setAttribute("align", pref("zenith.bar.tab-align", "start"));
  align();
  Undo.pref("zenith.bar.tab-align", align);
  const ro = new ResizeObserver(entries => {
    const r = entries.at(-1).contentRect, now = vertical ? r.height : r.width;
    if (Math.abs(now - room) < 4) return;
    room = now;
    draw();
  });
  ro.observe(m);
  Undo.add(() => ro.disconnect());
  for (const t of ["TabOpen", "TabClose", "TabMove", "TabSelect", "TabShow", "TabHide"]) Undo.on(gBrowser.tabContainer, t, draw);
  Undo.on(gBrowser.tabContainer, "TabAttrModified", e => {
    if (e.detail?.changed?.some(a => ["label", "image", "pending", "soundplaying", "muted", "busy", "attention", "zenith-peek"].includes(a)) || e.target.hasAttribute("zen-glance-tab")) draw();
  });
  Undo.on(window, "ZenithMedia", draw);
  for (const t of ["TabGrouped", "TabUngrouped", "TabGroupCollapse", "TabGroupExpand", "TabPinned", "TabUnpinned"]) Undo.on(window, t, draw);
  window.gZenWorkspaces?.addChangeListeners?.(draw);
  Undo.add(() => window.gZenWorkspaces?.removeChangeListeners?.(draw));
  for (const p of ["zenith.bar.tab-look", "zenith.bar.tab-crowd", "zenith.bar.tab-crowd-count", "zenith.bar.tab-awake", "zenith.bar.tab-scroll"]) Undo.pref(p, draw);
  draw();
}

// What's playing (Firefox's media controls of the tab): ▶/⏸ and its
// title and artist; the icon plays or pauses, the title goes to its tab,
// the wheel goes to the next thing playing (Shift+wheel skips a track).
function media(box) {
  const m = mod("media");
  const btn = node("button", { type: "button", class: "zb-media-play", title: "Play or pause" });
  const prev = node("button", { type: "button", class: "zb-media-skip", title: "Previous" });
  const next = node("button", { type: "button", class: "zb-media-skip", title: "Next" });
  const ic = icon("play"), text = node("span", { class: "zb-media-text" });
  btn.append(ic);
  prev.append(icon("prev"));
  next.append(icon("next"));
  m.append(prev, btn, next, text);
  m.hidden = true;
  box.append(m);
  const look = () => m.setAttribute("look", pref("zenith.bar.media-look", "title"));
  look();
  Undo.pref("zenith.bar.media-look", look);
  prev.addEventListener("click", () => ctrl?.prevTrack());
  next.addEventListener("click", () => ctrl?.nextTrack());
  let hovering = null;
  m.addEventListener("mouseenter", () => {
    if (pref("zenith.bar.media-hover", "off") !== "player") return;
    clearTimeout(hovering);
    hovering = setTimeout(async () => {
      if (!m.matches(":hover") || Popup.kind === "player") return;
      const { mediaCard } = await import("./dash.mjs");
      if (!m.matches(":hover") || Bar.gone) return;
      Popup.open(m, box => {
        const undo = [];
        mediaCard(box, undo);
        return () => undo.forEach(fn => fn());
      }, { kind: "player", hover: true });
    }, 350);
  });
  m.addEventListener("mouseleave", () => clearTimeout(hovering));
  Undo.add(() => clearTimeout(hovering));
  // (What's playing is the media hub's answer, in every space: zenith-plus,
  // MediaHub.)
  const H = () => window.ZenithMedia; // (started after the bar: looked up each time)
  let tab = null, ctrl = null;
  const draw = soon(() => {
    const Hub = H(), cur = Hub?.current, all = Hub?.list() ?? [];
    tab = cur?.tab ?? null;
    ctrl = tab ? Hub.ctrl(tab) : null;
    m.hidden = !tab || !ctrl;
    if (!tab || !ctrl) return;
    m.setAttribute("state", cur.state);
    m.toggleAttribute("elsewhere", !window.ZenithSpaceTabs?.shows(tab));
    if (all.length > 1) m.setAttribute("more", `+${all.length - 1}`);
    else m.removeAttribute("more");
    let meta = null;
    try {
      meta = ctrl.getMetadata();
    } catch {}
    put(text, [meta?.title || tab.label, meta?.artist].filter(Boolean).join(" · "));
    text.title = text.textContent;
    btn.title = `${ctrl.isPlaying ? "Pause" : "Play"}: ${text.textContent}`;
    setIcon(ic, ctrl.isPlaying ? "pause" : "play");
    m.toggleAttribute("playing", !!ctrl.isPlaying);
  });
  Undo.on(window, "ZenithMedia", draw);
  btn.addEventListener("click", () => {
    if (!ctrl) return;
    H()?.touch(tab);
    // (pause() needs who asked; Zen's own media controls say "user".)
    if (ctrl.isPlaying) ctrl.pause("user");
    else ctrl.play();
  });
  text.addEventListener("click", () => tab?.isConnected && window.ZenithSpaceTabs.go(tab));
  // (A middle click mutes or unmutes it.)
  m.addEventListener("auxclick", e => e.button === 1 && tab?.isConnected && tab.toggleMuteAudio());
  m.addEventListener("wheel", e => {
    // (With Shift: the next or previous track.)
    if (!e.shiftKey) return H()?.wheel(e);
    const d = e.deltaY || e.deltaX;
    if (!ctrl || Math.abs(d) < 1) return;
    if (d > 0) ctrl.nextTrack();
    else ctrl.prevTrack();
  }, { passive: true });
  draw();
}

// Downloads under way: how many and how far; once done, a tick (and how
// many) until you've looked, as browsers keep theirs. A click opens them.
function downloads(box) {
  const m = mod("downloads", "button");
  const ic = icon("download"), text = node("span", { class: "zb-value" });
  m.append(ic, label("Downloads"), text);
  const always = () => bool("zenith.bar.downloads-always", false);
  m.hidden = !always();
  m.title = "Downloads";
  box.append(m);
  const all = new Set(), running = new Set(), unseen = new Set();
  // (Seen once the list you opened is closed: the module stays till then.)
  m.addEventListener("click", () => Popup.open(m, box => {
    const undo = downloadsCard(box);
    return () => {
      if (typeof undo === "function") undo();
      unseen.clear();
      draw();
    };
  }, { kind: "downloads" }));
  const draw = soon(() => {
    const going = [...all].filter(d => !d.stopped), held = [...all].filter(paused);
    m.toggleAttribute("unseen", !going.length && unseen.size > 0);
    m.toggleAttribute("paused", !going.length && held.length > 0);
    const percent = list => {
      const sized = list.filter(d => d.hasProgress && d.totalBytes > 0);
      return sized.length ? Math.floor((100 * sized.reduce((a, d) => a + d.currentBytes, 0)) / sized.reduce((a, d) => a + d.totalBytes, 0)) : null;
    };
    if (going.length) {
      const pc = percent(going), speed = going.reduce((a, d) => a + (d.speed > 0 ? d.speed : 0), 0);
      put(text, `${going.length > 1 ? `${going.length} · ` : ""}${pc === null ? "…" : `${pc}%`}`);
      setIcon(ic, "download");
      // (How fast and how long, on hover: the bar keeps the percentage.)
      const one = going.length === 1 ? timeLeft(going[0]) : "";
      m.title = [`Downloading${going.length > 1 ? ` ${going.length}` : ""}`, speed > 0 && `${bytes(speed)}/s`, one].filter(Boolean).join(" · ");
      m.hidden = false;
    } else if (held.length) {
      // A paused download keeps the module, as one still to finish.
      const pc = percent(held);
      put(text, `${held.length > 1 ? `${held.length} · ` : ""}${pc === null ? "" : `${pc}%`}`);
      setIcon(ic, "pause");
      m.title = `${held.length} download${held.length > 1 ? "s" : ""} paused: a click shows ${held.length > 1 ? "them" : "it"}`;
      m.hidden = false;
    } else if (unseen.size) {
      put(text, unseen.size > 1 ? `${unseen.size}` : "");
      setIcon(ic, "done");
      m.title = `${unseen.size} download${unseen.size > 1 ? "s" : ""} finished: a click shows ${unseen.size > 1 ? "them" : "it"}`;
      m.hidden = false;
    } else {
      put(text, "");
      setIcon(ic, "download");
      m.title = "Downloads";
      m.hidden = !always();
    }
  });
  Undo.pref("zenith.bar.downloads-always", draw);
  // (Finished while watched: one you haven't seen. Those already done when
  // the bar came are seen.)
  const watch = d => {
    if (!d.stopped) running.add(d);
    else if (running.delete(d) && d.succeeded) unseen.add(d);
  };
  const view = {
    onDownloadAdded: d => {
      all.add(d);
      watch(d);
      draw();
    },
    onDownloadChanged: d => {
      watch(d);
      draw();
    },
    onDownloadRemoved: d => {
      all.delete(d);
      running.delete(d);
      unseen.delete(d);
      draw();
    },
  };
  const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
  let list = null;
  Downloads.getList(Downloads.ALL).then(l => {
    if (Bar.gone) return;
    list = l;
    l.addView(view);
  });
  Undo.add(() => list?.removeView(view));
}

// Zenith's timers and pomodoros (Peek: timer 10m tea): the next to end,
// ticking each second while one runs.
function timers(box) {
  const m = mod("timers", "button");
  const ic = icon("timer"), text = node("span");
  m.append(ic, text);
  m.hidden = true;
  box.append(m);
  m.addEventListener("click", () => Popup.open(m, timersCard, { kind: "timers" }));
  let stopTick = null;
  const read = () => {
    try {
      const list = JSON.parse(P.getStringPref("zenith.internal.timers", "[]"));
      return Array.isArray(list) ? list.filter(t => t && t.end > Date.now()) : [];
    } catch {
      return [];
    }
  };
  const draw = () => {
    const list = read().sort((a, b) => a.end - b.end), next = list[0];
    m.hidden = !next;
    if (!next) {
      m.style.width = "";
      stopTick?.();
      stopTick = null;
      return;
    }
    const s = Math.max(0, Math.ceil((next.end - Date.now()) / 1000));
    const h = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = `${s % 60}`.padStart(2, "0");
    const was = text.zbText?.length;
    put(text, `${next.label ? `${next.label} ` : ""}${h ? `${h}:${`${mm}`.padStart(2, "0")}` : mm}:${ss}${list.length > 1 ? ` +${list.length - 1}` : ""}`);
    // (Measured once it's in the window, and again as its length changes.)
    if (text.zbText.length !== was || !m.style.width) requestAnimationFrame(() => fixWidth(m));
    m.title = "Timers (a click lists them)";
    stopTick ??= Tick.add(1, draw);
  };
  Undo.pref("zenith.internal.timers", draw);
  Undo.add(() => stopTick?.());
  draw();
}

// Extensions: those pinned to the toolbar, each a button of its own (its
// popup drops from the bar), then Firefox's extensions panel, as a tray.
function tray(box) {
  const C = window.CustomizableUI, pins = mod("tray-pins");
  const pin = id => {
    const w = C.getWidget(id)?.forWindow(window), real = w?.node?.querySelector(".unified-extensions-item-action-button") ?? w?.node;
    if (!real) return null;
    const b = node("button", { type: "button", class: "zb-pin", title: real.getAttribute("label") || real.getAttribute("tooltiptext") || "" });
    const img = node("span", { class: "zb-pin-icon", "aria-hidden": "true" }), shown = real.querySelector(".toolbarbutton-icon");
    if (shown) img.style.backgroundImage = getComputedStyle(shown).listStyleImage;
    b.append(img);
    b.addEventListener("click", () => {
      Popup.close();
      // (Firefox drops an extension's popup from its toolbar button,
      // wherever that is: moved under this one once it shows.)
      const edge = b.closest(".zenith-bar")?.getAttribute("edge") ?? "top";
      const moved = e => {
        if (e.target.localName !== "panel") return;
        document.removeEventListener("popupshown", moved, true);
        try {
          e.target.moveToAnchor(b, { top: "after_start", bottom: "before_start", left: "end_before", right: "start_before" }[edge]);
        } catch {}
      };
      document.addEventListener("popupshown", moved, true);
      setTimeout(() => document.removeEventListener("popupshown", moved, true), 3000);
      try {
        const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
        const { ExtensionCommon } = ChromeUtils.importESModule("resource://gre/modules/ExtensionCommon.sys.mjs");
        const policy = WebExtensionPolicy.getActiveExtensions().find(p => `${ExtensionCommon.makeWidgetId(p.id)}-browser-action` === id);
        ExtensionParent.apiManager.global.browserActionFor(policy?.extension)?.triggerAction(window);
      } catch (err) {
        console.error("[Zenith] bar: a pinned extension", err);
      }
    });
    return b;
  };
  const draw = () => {
    const ids = [];
    for (const area of C?.areas ?? []) {
      if (C.getAreaType(area) !== C.TYPE_TOOLBAR) continue;
      for (const id of C.getWidgetIdsInArea(area)) if (id.endsWith("-browser-action")) ids.push(id);
    }
    pins.replaceChildren(...ids.map(pin).filter(Boolean));
    pins.hidden = !pins.childElementCount;
  };
  const listener = { onWidgetAdded: draw, onWidgetRemoved: draw, onWidgetMoved: draw, onWidgetAfterDOMChange: draw, onWidgetDestroyed: draw };
  C?.addListener(listener);
  Undo.add(() => C?.removeListener(listener));
  draw();
  // (An extension's icon comes a moment after its button.)
  const later = setTimeout(draw, 1500);
  Undo.add(() => clearTimeout(later));
  box.append(pins);
  const m = mod("tray", "button");
  m.id = "zenith-bar-tray";
  m.title = "Extensions";
  m.append(icon("tray"), label("Extensions"));
  // Firefox's own extensions panel, dropping from here (not from its button
  // in the sidebar, which would bring the sidebar out).
  m.addEventListener("click", e => {
    const U = window.gUnifiedExtensions;
    if (!U) return;
    Popup.close();
    const panel = U.panel;
    if (panel.state === "open" || panel.state === "showing") return void PanelMultiView.hidePopup(panel);
    m.open = false;
    U.togglePanel(e, "zenith_bar", panel, "unified-extensions-view", m).catch(err => console.error("[Zenith] bar extensions", err));
  });
  box.append(m);
}

// The space's layout: its picture and name (monocle, dwindle, master,
// scroller); a click lists them to pick one (Alt+Y: the next). (Zenith's
// layouts may start after the bars: drawn when they tell, ZenithLayout.)
function layout(box) {
  const m = mod("layout", "button"), ic = icon("dwindle"), text = node("span", { class: "zb-value" });
  m.append(ic, label("Layout"), text);
  box.append(m);
  const draw = () => {
    const L = window.ZenithLayouts, how = L?.of() ?? "dwindle";
    setIcon(ic, how);
    put(text, how);
    m.title = `Layout: ${L?.NAMES[how] ?? how} · a click picks another (Alt+Y: the next)`;
  };
  m.addEventListener("click", () => Popup.open(m, layoutCard, { kind: "layout" }));
  Undo.on(window, "ZenithLayout", draw);
  draw();
}

// The overview (Alt+O), as a button.
function overview(box) {
  const m = mod("overview", "button");
  m.title = "Overview (Alt+O)";
  m.append(icon("overview"), label("Overview"));
  m.addEventListener("click", () => window.ZenithOverview?.toggle());
  box.append(m);
}

// The clock, in your format; a click shows the date instead, and back.
function clock(box) {
  const m = mod("clock", "button");
  const text = node("span"), day = node("span", { class: "zb-clock-date" });
  m.append(text, day);
  box.append(m);
  let alt = false, stop = null;
  const FORMATS = {
    hm: { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
    dhm: { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
    iso: null,
    hms: { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" },
    "12h": { hour: "numeric", minute: "2-digit", hour12: true },
  };
  const DATE = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  let fmt = null, look = "";
  const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "short" }), MONTH = new Intl.DateTimeFormat(undefined, { month: "short" });
  // On a side bar (Bars › The clock on a side bar): stacked, and under the
  // time nothing, the weekday, the seconds, the date, or the day over the month.
  // (A wide side bar has room for the clock's own one line: the side looks are the rail's.)
  const sideLook = () => (m.closest('.zenith-bar[vertical][width="rail"]') ? pref("zenith.bar.side-clock", "auto") : null);
  const draw = () => {
    const now = new Date(), p = n => `${n}`.padStart(2, "0");
    const rail = !!m.closest('.zenith-bar[vertical][width="rail"]'), side = sideLook();
    const hm = `${p(now.getHours())}:${p(now.getMinutes())}`, dm = `${p(now.getDate())}.${p(now.getMonth() + 1)}`;
    put(day, "");
    m.setAttribute("side", side ?? "");
    if (rail || (side && side !== "auto")) {
      const time = look === "12h" ? fmt.format(now).replace(/\s+/, "\n") : `${p(now.getHours())}\n${p(now.getMinutes())}`;
      put(text, side === "seconds" ? `${time}\n${p(now.getSeconds())}` : time);
      if (side === "weekday") put(day, WEEKDAY.format(now));
      else if (side === "date") put(day, dm);
      else if (side === "stacked") put(day, `${now.getDate()}\n${MONTH.format(now).replace(/\.$/, "")}`);
      else if (side === "auto" && (alt || ["dhm", "iso", "hm-date"].includes(look))) put(day, dm);
    } else if (alt) put(text, DATE.format(now));
    else if (look === "iso") put(text, `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${hm}`);
    else if (look === "hm-date") put(text, `${hm} | ${dm}`);
    else put(text, fmt.format(now));
    m.title = DATE.format(now);
  };
  const setup = () => {
    look = pref("zenith.bar.clock", "hm");
    m.hidden = look === "off";
    stop?.();
    stop = null;
    if (look === "off") return;
    fmt = new Intl.DateTimeFormat(undefined, FORMATS[look] ?? FORMATS.hm);
    stop = Tick.add(look === "hms" || sideLook() === "seconds" ? 1 : 60, draw);
    draw();
    requestAnimationFrame(() => fixWidth(m));
  };
  // A click opens the Dash (its calendar has the date); a middle click shows
  // the date in place, and back.
  m.addEventListener("click", () => window.ZenithDash?.toggle(m));
  m.addEventListener("auxclick", e => {
    if (e.button !== 1) return;
    alt = !alt;
    draw();
    requestAnimationFrame(() => fixWidth(m));
  });
  Undo.pref("zenith.bar.clock", setup);
  Undo.pref("zenith.bar.side-clock", setup);
  Undo.add(() => stop?.());
  setup();
}

// The weather (Settings › Bars › Weather; wttr.in, kept 30 minutes for every
// window): the sky and the temperature; a click opens the Dash.
function weather(box) {
  const m = mod("weather", "button"), ic = icon("cloud"), text = node("span");
  m.append(ic, text);
  m.hidden = true;
  box.append(m);
  m.addEventListener("click", () => window.ZenithDash?.toggle(m));
  const draw = w => {
    if (!w?.now) return;
    m.hidden = false;
    put(text, `${w.now.t}${w.unit}`);
    setIcon(ic, w.now.sky);
    m.title = `${w.where ? `${w.where}: ` : ""}${w.now.text}, ${w.now.t}${w.unit} (feels ${w.now.feels}${w.unit})`;
  };
  draw(Weather.cached());
  // (Another window fetched it.)
  Undo.pref(Weather.CACHE, () => draw(Weather.cached()));
  Undo.pref("zenith.bar.weather-place", () => Weather.get().then(draw));
  // Now, then looked at every ten minutes; fetched only once it's half an hour old.
  Weather.get().then(w => !Bar.gone && draw(w));
  Undo.add(Tick.add(600, () => Weather.get().then(draw)));
}

// What the browser uses (Settings › Bars › What the browser uses): its memory, read
// every 30 seconds while the window is in front; a click opens the Dash.
function resources(box) {
  const m = mod("resources", "button"), text = node("span", { class: "zb-value" });
  m.append(icon("memory"), label("Memory"), text);
  box.append(m);
  m.addEventListener("click", () => window.ZenithDash?.toggle(m));
  const draw = async () => {
    if (!document.hasFocus() && text.zbText) return;
    const s = await System.sample();
    if (Bar.gone) return;
    put(text, bytes(s.memory));
    m.title = `The browser uses ${bytes(s.memory)} · ${s.awake} tabs awake, ${s.asleep} asleep`;
  };
  draw();
  Undo.add(Tick.add(30, draw));
}

// Trackers Firefox blocked on the page you're on: a shield and how many
// (none: hidden); a click lists them.
function privacy(box) {
  const m = mod("privacy", "button"), text = node("span", { class: "zb-value" });
  m.append(icon("shield"), label("Trackers blocked"), text);
  m.hidden = true;
  box.append(m);
  let timer = null;
  const draw = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const c = await Trackers.count();
      if (Bar.gone) return;
      m.hidden = !c.total;
      put(text, `${c.total}`);
      m.title = `${c.total} tracker${c.total === 1 ? "" : "s"} blocked on this page`;
    }, 500);
  };
  const listener = {
    onContentBlockingEvent: draw,
    onLocationChange: (wp, req, loc, flags) => wp?.isTopLevel && !(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT) && draw(),
  };
  gBrowser.addProgressListener(listener);
  Undo.add(() => {
    clearTimeout(timer);
    gBrowser.removeProgressListener(listener);
  });
  Undo.on(gBrowser.tabContainer, "TabSelect", draw);
  m.addEventListener("click", () => Popup.open(m, trackersCard, { kind: "trackers" }));
  draw();
}

// How pages look (Zenith's Site appearance): a click goes dark or light
// and back to automatic; a right-click sets this space's own.
function appearance(box) {
  const A = window.ZenithAppearance;
  if (!A) return;
  const m = mod("appearance", "button"), ic = icon("moon"), value = node("span", { class: "zb-value" });
  m.append(ic, label("Pages"), value);
  box.append(m);
  const draw = () => {
    const dark = A.isDark(), forced = A.forced();
    setIcon(ic, dark ? "moon" : "sun");
    put(value, forced ?? `auto · ${dark ? "dark" : "light"}`);
    m.toggleAttribute("forced", !!forced);
    m.title = `${A.describe()} · click: ${forced ? "automatic" : dark ? "light" : "dark"} · right-click: more`;
  };
  m.addEventListener("click", () => {
    A.toggle();
    draw();
  });
  m.addEventListener("contextmenu", e => {
    e.preventDefault();
    Popup.open(m, appearanceCard, { kind: "appearance" });
  });
  for (const p of [A.PREF, A.AUTO, "zen.view.window.scheme"]) Undo.pref(p, draw);
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  Undo.on(mq, "change", draw);
  draw();
}

// A power button instead of the window's own (Settings › Bars › Window
// buttons: a power button): minimise, maximise, close the window, a new
// window, restart, quit.
function power(box) {
  const m = mod("power", "button");
  m.title = "Window and Zen";
  m.append(icon("power"), label("Power"));
  m.addEventListener("click", () => Popup.open(m, powerCard, { kind: "power" }));
  box.append(m);
}

// The window's own buttons (minimise, maximise, close), moved into the bar
// at the top so it's the title bar; back where they were as the bar goes.
function buttons(box) {
  const m = mod("buttons");
  box.append(m);
  const take = () => {
    const b = document.querySelector(".titlebar-buttonbox-container");
    if (!b || b.parentNode === m) return;
    Bar.buttonsHome ??= { parent: b.parentNode, next: b.nextSibling };
    m.append(b);
  };
  take();
  // (Zen may put them back as it rearranges its toolbars: taken again.)
  const mo = new MutationObserver(() => !m.querySelector(".titlebar-buttonbox-container") && take());
  mo.observe(document.getElementById("zen-main-app-wrapper") ?? document.body, { childList: true, subtree: true });
  Undo.add(() => {
    mo.disconnect();
    const b = m.querySelector(".titlebar-buttonbox-container"), home = Bar.buttonsHome;
    if (b && home?.parent?.isConnected) home.parent.insertBefore(b, home.next?.parentNode === home.parent ? home.next : null);
    Bar.buttonsHome = null;
  });
}

/* --- The bar itself ------------------------------------------------------------ */

// Every module, by the name a bar's list uses (BarLoader.MODULES labels them).
const MODULES = {
  launcher, spaces, mode: modeSlot, title, tabs: tasks, media, downloads, timers, trackers: privacy,
  weather, memory: resources, appearance, extensions: tray, clock, buttons, power, layout, overview,
};

// The bars' empty space as a window-dragging area. Firefox only reads that
// from its own style sheets (not a mod's), so it's loaded as one, once.
function dragArea() {
  if (window.zenithBarDrag) return;
  window.zenithBarDrag = true;
  const css = ".zenith-bar:not([collapsible]) { -moz-window-dragging: drag; } " +
              ".zenith-bar .zb-mod, .zenith-bar button, .zenith-bar input { -moz-window-dragging: no-drag; }";
  try {
    window.windowUtils.loadSheetUsingURIString("data:text/css," + encodeURIComponent(css), window.windowUtils.AGENT_SHEET);
  } catch (e) {
    console.error("[Zenith] bar: window dragging", e);
  }
}

const Bar = {
  // A bar on an edge: its id (the top one is "zenith-bar"), whether it
  // stands up (left, right) and whether it hides until the pointer comes.
  build(edge, parts) {
    dragArea();
    this.building = edge; // (a module's icons are its bar's)
    const bar = node("div", { id: edge === "top" ? "zenith-bar" : `zenith-bar-${edge}`, class: "zenith-bar", edge, role: "toolbar", "aria-label": `Zenith bar (${edge})` });
    if (edge === "left" || edge === "right") {
      bar.setAttribute("vertical", "true");
      bar.setAttribute("width", pref("zenith.bar.side-width", "rail"));
    }
    // How it shows (Bars › How the … bar shows): taking its room, over the
    // page, or hiding until reached; in full screen, Bars › In full screen.
    const show = () => {
      const fs = window.fullScreen && !document.fullscreenElement, inFs = pref("zenith.bar.fullscreen", "hide");
      const how = fs && inFs !== "keep" ? inFs : pref(`zenith.bar.display-${edge}`, "reserved");
      bar.toggleAttribute("collapsible", how === "hide");
      bar.toggleAttribute("overlay", how === "overlay");
    };
    show();
    // (Full screen: the gaps toward the page follow, Bar.look().)
    const again = () => {
      show();
      if (this.bars?.includes(bar)) this.look();
    };
    window.addEventListener("fullscreen", () => setTimeout(again, 0));
    window.addEventListener("sizemodechange", again);
    // The bar's empty space moves the window, as a title bar's (a double
    // click maximises it or gives it back). Natively where Firefox lets it
    // (dragArea(): Windows' snapping too); else the window follows the
    // pointer from here.
    bar.addEventListener("pointerdown", e => {
      if (e.button !== 0 || e.target.closest?.(".zb-mod, button, input, select, a")) return;
      if (e.detail === 2) {
        if (window.windowState === window.STATE_MAXIMIZED) window.restore();
        else window.maximize();
        return;
      }
      const x0 = e.screenX, y0 = e.screenY;
      let wx = window.screenX, wy = window.screenY, moving = false;
      const move = m => {
        if (!(m.buttons & 1)) return up();
        const dx = m.screenX - x0, dy = m.screenY - y0;
        if (!moving && Math.hypot(dx, dy) < 4) return;
        if (!moving && window.windowState === window.STATE_MAXIMIZED) {
          // (Out of maximised: the window comes back under the pointer.)
          const at = (x0 - window.screenX) / window.outerWidth;
          window.restore();
          wx = x0 - at * window.outerWidth;
          wy = window.screenY;
        }
        moving = true;
        window.moveTo(Math.round(wx + dx), Math.round(wy + dy));
      };
      const up = () => {
        bar.removeEventListener("pointermove", move);
        bar.removeEventListener("pointerup", up);
        try {
          bar.releasePointerCapture(e.pointerId);
        } catch {}
      };
      try {
        bar.setPointerCapture(e.pointerId);
      } catch {}
      bar.addEventListener("pointermove", move);
      bar.addEventListener("pointerup", up);
    });
    // A right-click: this bar's menu (its modules, hiding, its look…).
    bar.addEventListener("contextmenu", e => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      const at = { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY, width: 0, height: 0 };
      const anchor = { getBoundingClientRect: () => at, closest: () => bar, contains: () => false };
      const name = e.target.closest?.(".zb-mod")?.getAttribute("mod") ?? null;
      Popup.open(anchor, box => barMenu(box, edge, name), { kind: "bar-menu" });
    });
    const left = node("div", { class: "zb-left" }), centre = node("div", { class: "zb-centre" }), right = node("div", { class: "zb-right" });
    bar.append(left, centre, right);
    for (const [side, fn] of parts) fn({ left, centre, right }[side]);
    if (parts.some(([, fn]) => fn === tasks)) bar.setAttribute("tasks", "true");
    this.building = null;
    return bar;
  },

  // The space's colour (its container's, or its own), for the markers:
  // a property on each bar, again as you go to another space.
  mark() {
    const s = window.gZenWorkspaces?.getActiveWorkspace?.(), how = pref("zenith.bar.marker", "container");
    let colour = null;
    if (how !== "accent" && s) {
      if (how === "container" && s.containerTabId) {
        const name = window.ContextualIdentityService?.getPublicIdentityFromId(s.containerTabId)?.color;
        if (name && name !== "toolbar") {
          const probe = (this.probe ??= document.documentElement.appendChild(node("span", { hidden: "true" })));
          probe.className = `identity-color-${name}`;
          colour = getComputedStyle(probe).getPropertyValue("--identity-tab-color").trim() || null;
        }
      }
      if (!colour) {
        const c = s.theme?.gradientColors?.find(x => x?.isPrimary)?.c ?? s.theme?.gradientColors?.[0]?.c;
        colour = Array.isArray(c) ? `rgb(${c.slice(0, 3).join(" ")})` : c ? String(c) : null;
      }
    }
    for (const bar of this.bars) {
      if (colour) bar.style.setProperty("--zb-space-colour", colour);
      else bar.style.removeProperty("--zb-space-colour");
    }
  },

  look() {
    for (const bar of this.bars) {
      const edge = bar.getAttribute("edge"), my = key => mine(edge, key);
      // Each bar's own look and shape (Bars, for one bar or all: looks.mjs),
      // Hyprland rices' knobs: inline, every one a value.
      bar.setAttribute("look", my("style"));
      bar.setAttribute("size", my("size"));
      // (Its own font, else the browser's.)
      const font = my("font").trim().replace(/["\\;{}]/g, "");
      if (font) bar.style.setProperty("--zb-own-font", `"${font}"`);
      else bar.style.removeProperty("--zb-own-font");
      bar.setAttribute("length", my("length"));
      bar.setAttribute("border", my("border"));
      bar.setAttribute("separators", my("separators"));
      bar.setAttribute("marker", pref("zenith.bar.marker"));
      // (0.16.0's dot and short line: now the ring and the top line.)
      const hint = pref("zenith.bar.container-hint");
      bar.setAttribute("hint", { dot: "ring", line: "top" }[hint] ?? hint);
      bar.setAttribute("rows", pref("zenith.bar.side-rows"));
      bar.setAttribute("marks", pref("zenith.bar.tab-marks"));
      bar.setAttribute("colors", pref("zenith.bar.colors", "mono"));
      bar.setAttribute("spaces-look", pref("zenith.bar.spaces-look", "pill"));
      const set = (k, v) => bar.style.setProperty(k, v);
      const h = parseInt(my("size"), 10);
      set("--zb-h", `${h}px`);
      set("--zb-pad", `${Math.max(2, Math.round(h * 0.13))}px`);
      set("font-size", `${Math.round(9 + h / 7.5)}px`);
      if (bar.hasAttribute("vertical")) set("--zb-w", `${pref(pref("zenith.bar.side-width") === "wide" ? "zenith.bar.wide-px" : "zenith.bar.rail-px")}px`);
      set("--zb-m", `${my("margin")}px`);
      set("--zb-bar-radius", `${my("corners")}px`);
      set("--zb-alpha", `${my("opacity")}%`);
      bar.toggleAttribute("solid", my("opacity") === "100");
      bar.toggleAttribute("bare", my("opacity") === "0");
      set("--zb-radius", `${my("module-corners")}px`);
      set("--zb-gap", `${my("spacing")}px`);
    }
    // The bars taking their room with a margin: it's the gap toward the page.
    const room = this.bars.filter(b => !b.hasAttribute("overlay") && !b.hasAttribute("collapsible"));
    // How much of the window's top and bottom they take (the compact
    // sidebar floats between them, not under them).
    document.documentElement.toggleAttribute("zenith-bar-room", room.some(b => !b.hasAttribute("vertical")));
    for (const edge of ["top", "bottom"]) {
      const b = room.find(x => x.getAttribute("edge") === edge);
      if (b) document.documentElement.style.setProperty(`--zth-bar-${edge}-room`, `${parseInt(mine(edge, "size"), 10) + 2 * parseInt(mine(edge, "margin"), 10)}px`);
      else document.documentElement.style.removeProperty(`--zth-bar-${edge}-room`);
    }
    document.documentElement.setAttribute("zenith-bar-spaced", room.filter(b => parseInt(mine(b.getAttribute("edge"), "margin"), 10) > 0).map(b => b.getAttribute("edge")).join(" "));
    // A floating bar's gap and corners are the page's too (it floats with it).
    const float = room.find(b => b.getAttribute("look") === "floating" || (b.getAttribute("look") === "islands" && b.hasAttribute("bare"))), rs = document.documentElement.style;
    if (float) {
      rs.setProperty("--zb-float-gap", `${Math.max(4, parseInt(mine(float.getAttribute("edge"), "margin"), 10))}px`);
      rs.setProperty("--zb-float-radius", `${mine(float.getAttribute("edge"), "corners")}px`);
    } else for (const v of ["--zb-float-gap", "--zb-float-radius"]) rs.removeProperty(v);
    // (Another look, size or font: the fixed-width modules measured again.)
    requestAnimationFrame(() => {
      for (const bar of this.bars) for (const m of bar.querySelectorAll(".zb-mod[fixed]")) fixWidth(m);
    });
  },

  // Each edge's bar (Settings › Bar): its status (spaces, the tab you're on,
  // what's playing, the clock…), its tabs, or both.
  start(api) {
    const t0 = performance.now();
    this.api = api;
    this.gone = false;
    Tick.init();
    const app = document.getElementById("zen-main-app-wrapper"), browser = document.getElementById("browser");
    this.bars = [];
    this.modeNodes = [];
    // (The window's own buttons are one element: in the first bar that asks.)
    let withButtons = false;
    for (const edge of EDGES) {
      if (!api.on(edge)) continue;
      const lists = api.lists(edge), parts = [];
      for (const side of ["left", "centre", "right"]) {
        for (const name of lists[side]) {
          if (name === "buttons") {
            if (withButtons) continue;
            withButtons = true;
          }
          if (MODULES[name]) parts.push([side, MODULES[name]]);
        }
      }
      if (!parts.length) continue;
      const bar = this.build(edge, parts);
      if (edge === "top") app.prepend(bar);
      else if (edge === "bottom") app.append(bar);
      else if (edge === "left") browser.prepend(bar);
      else browser.append(bar);
      this.bars.push(bar);
    }
    document.documentElement.setAttribute("zenith-bar", this.bars.map(b => b.getAttribute("edge")).join(" "));
    // (Zen's own window buttons elsewhere are hidden while a bar is on: in a
    // bar, or nowhere.)
    document.documentElement.setAttribute("zenith-bar-buttons", withButtons ? "bar" : "none");
    const hides = this.bars.filter(b => b.hasAttribute("collapsible")).map(b => b.getAttribute("edge"));
    if (hides.length) document.documentElement.setAttribute("zenith-bar-hides", hides.join(" "));
    this.look();
    for (const p of [...BAR_KEYS.flatMap(k => [`zenith.bar.${k}`, ...EDGES.map(e => Bars.pref(e, k))]), "zenith.bar.side-width", "zenith.bar.marker",
                     "zenith.bar.container-hint", "zenith.bar.side-rows", "zenith.bar.tab-marks", "zenith.bar.rail-px", "zenith.bar.wide-px",
                     "zenith.bar.colors", "zenith.bar.spaces-look"]) {
      Undo.pref(p, () => this.look());
    }
    this.mark();
    const mark = () => this.mark();
    window.gZenWorkspaces?.addChangeListeners?.(mark);
    Undo.add(() => window.gZenWorkspaces?.removeChangeListeners?.(mark));
    Undo.on(window, "ZenWorkspaceDataChanged", mark);
    (window.zenithStartup ??= []).push({ script: "bar", name: "bar", at: Math.round(t0), ms: +(performance.now() - t0).toFixed(1) });
  },

  mode(text) {
    if (!this.modeNodes?.length) return false;
    for (const m of this.modeNodes) {
      put(m, text ?? "");
      m.hidden = !text;
    }
    return true;
  },

  stop() {
    this.gone = true;
    Popup.close();
    Tick.stop();
    Undo.run();
    for (const bar of this.bars ?? []) bar.remove();
    this.bars = [];
    this.modeNodes = [];
    document.documentElement.removeAttribute("zenith-bar");
    document.documentElement.removeAttribute("zenith-bar-buttons");
    document.documentElement.removeAttribute("zenith-bar-hides");
    for (const v of ["--zb-float-gap", "--zb-float-radius"]) document.documentElement.style.removeProperty(v);
    document.documentElement.removeAttribute("zenith-bar-spaced");
    for (const v of ["--zth-bar-top-room", "--zth-bar-bottom-room"]) document.documentElement.style.removeProperty(v);
    document.documentElement.removeAttribute("zenith-bar-room");
    this.probe?.remove();
    this.probe = null;
  },
};

export function start(api) {
  Bar.start(api);
  return Bar;
}
