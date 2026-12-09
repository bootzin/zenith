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

