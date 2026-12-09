// SPDX-License-Identifier: GPL-3.0-or-later
// about:keyboard, with Zenith (zenith-plus.uc.mjs, ZenithKeys): its search
// box finds a shortcut by its keys as well as by its name ("alt+l",
// "ctrl shift t", "alt y": every key typed is in it), and a Conflicts
// button shows only the shortcuts that share their keys with another, each
// marked with what it shares them with and which of them runs (the window
// says: the Shell's keys come first, then Firefox's in its own order).
// Firefox's own search (by name) runs first; this adds the shortcuts whose
// keys match.

const ALIASES = { control: "ctrl", accel: "ctrl", cmd: "meta", command: "meta", win: "meta", windows: "meta", super: "meta",
                  option: "alt", opt: "alt", esc: "escape", return: "enter", del: "delete", spacebar: "space", " ": "space" };

// Two shortcuts on the same keys that do the same thing aren't a conflict:
// Zen's and the Shell's "go to space N".
const SAME = [[/^zen-workspace-switch-(\d+)$/, /^zenith-shell-key-space-(\d+)$/]];
function same(a, b) {
  return SAME.some(([x, y]) => {
    const m = a.match(x) ?? b.match(x), n = b.match(y) ?? a.match(y);
    return !!m && !!n && m[1] === n[1];
  });
}

// The page's own elements (moz-input-text, moz-card) keep their value and
// state in properties the page defines: read and set through the page's
// view of them.
const page = el => el?.wrappedJSObject ?? el;

// "Alt+Shift+Y" or "alt shift y" → ["alt", "shift", "y"].
function keysOf(text) {
  const t = String(text ?? "").toLowerCase().trim();
  if (!t) return [];
  const parts = t === "+" ? ["+"] : t.split(/\s*\+\s*|\s+/).filter(Boolean);
  return parts.map(p => ALIASES[p] ?? p);
}

export class ZenithKeyboardChild extends JSWindowActorChild {
  handleEvent() {
    const doc = this.document;
    if (!doc || doc.zenithKeys) return;
    doc.zenithKeys = true;
    const win = this.contentWindow;
    let tries = 0;
    const ready = () => {
      if (doc.querySelector("#table .key") && doc.getElementById("search")) this.setup(doc, win);
      else if (++tries < 100) win.setTimeout(ready, 150);
    };
    ready();
  }

  setup(doc, win) {
    const search = doc.getElementById("search"), table = doc.getElementById("table");
    const shortcut = row => page(row.querySelector(".currentShortcut"))?.value ?? "";
    let only = false;
    // The Conflicts button, beside the search box.
    const button = doc.createElement("button");
    button.id = "zenith-conflicts";
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    const style = doc.createElement("style");
    style.textContent = `
      #zenith-conflicts { margin-inline-start: 8px; padding: 4px 12px; border-radius: 6px; border: 1px solid color-mix(in srgb, currentColor 25%, transparent);
        background: transparent; color: inherit; font: inherit; cursor: pointer; white-space: nowrap; }
      #zenith-conflicts:not([data-count="0"]) { border-color: light-dark(#b3261e, #ffb4ab); color: light-dark(#b3261e, #ffb4ab); }
      #zenith-conflicts[aria-pressed="true"] { background: light-dark(#b3261e, #ffb4ab); color: light-dark(white, #410e0b); }
      #zenith-conflicts[data-count="0"] { opacity: 0.6; }
      .key.zenith-clash { background: color-mix(in srgb, light-dark(#b3261e, #ffb4ab) 9%, transparent); border-radius: 6px; }
      .zenith-conflict { display: block; margin-top: 2px; font-size: 0.85em; color: light-dark(#b3261e, #ffb4ab); }
      .zenith-conflict b { font-weight: 600; }
      .key.zenith-clash .currentShortcut { outline: 2px solid light-dark(#b3261e, #ffb4ab); outline-offset: 1px; border-radius: 4px; }
      .key.zenith-loses .currentShortcut { text-decoration: line-through; }`;
    doc.head.append(style);
    (search.parentNode ?? doc.body).insertBefore(button, search.nextSibling);
    search.setAttribute("placeholder", "Search by name or keys (alt+l, ctrl shift t)");

    // Which shortcuts share their keys, and with what.
    const clashes = () => {
      const by = new Map();
      for (const row of table.querySelectorAll(".key")) {
        const k = keysOf(shortcut(row)).sort().join("+");
        if (!k) continue;
        (by.get(k) ?? by.set(k, []).get(k)).push(row);
      }
      const out = new Map(), groups = [];
      for (const rows of by.values()) {
        if (rows.length < 2) continue;
        const group = [];
        for (const r of rows) {
          const others = rows.filter(x => x !== r && !same(x.dataset.id ?? "", r.dataset.id ?? ""));
          if (!others.length) continue;
          out.set(r, others);
          group.push(r);
        }
        if (group.length > 1) groups.push(group);
      }
      return { out, groups };
    };
    let clash = new Map(), wins = new Map(), asked = "";
    // Each row's note: what it shares its keys with, and which one runs.
    const notes = () => {
      for (const row of table.querySelectorAll(".key")) {
        const others = clash.get(row);
        row.classList.toggle("zenith-clash", !!others);
        let note = row.querySelector(".zenith-conflict");
        const winner = others && wins.get(row);
        row.classList.toggle("zenith-loses", !!winner && winner !== row);
        if (!others) {
          note?.remove();
          continue;
        }
        if (!note) {
          note = doc.createElement("span");
          note.className = "zenith-conflict";
          (row.querySelector(".key-label-container") ?? row.querySelector(".key-content") ?? row).append(note);
        }
        note.textContent = `Same keys as ${others.map(x => x.dataset.label).join(", ")}`;
        if (winner) {
          const b = doc.createElement("b");
          b.textContent = winner === row ? " · this one runs" : ` · ${winner.dataset.label} runs instead`;
          note.append(b);
        }
      }
    };
    const mark = () => {
      const found = clashes();
      clash = found.out;
      notes();
      // (Which of each group runs: the window knows.)
      const ids = found.groups.map(g => g.map(r => r.dataset.id ?? ""));
      const key = JSON.stringify(ids);
      if (key !== asked) {
        asked = key;
        this.sendQuery("winners", ids).then(w => {
          wins = new Map(found.groups.flatMap((g, i) => g.map(r => [r, g.find(x => x.dataset.id === w?.[i]) ?? null])));
          notes();
        }).catch(() => {});
      }
      const n = found.groups.length;
      button.dataset.count = String(n);
      button.textContent = !n ? "No conflicts" : only ? `Showing ${n} conflict${n === 1 ? "" : "s"} · Show all` : `Show conflicts (${n})`;
    };

    // The page's search (by name) has run: rows whose keys match are shown
    // too, and with Conflicts on, only the clashing ones.
    const filter = () => {
      const q = (page(search).value ?? "").trim().toLowerCase(), want = keysOf(q);
      for (const row of table.querySelectorAll(".key")) {
        const name = !q || (row.dataset.label ?? "").toLowerCase().includes(q);
        const have = keysOf(shortcut(row));
        const keys = !!want.length && want.every(k => have.includes(k));
        const show = (name || keys) && (!only || clash.has(row));
        row.hidden = !show;
        row.classList.toggle("hidden", !show);
      }
      const cards = [...table.querySelectorAll(".category")];
      cards.forEach((card, i) => {
        const any = !!card.querySelector(".key:not([hidden])");
        card.hidden = !any;
        card.classList.toggle("hidden", !any);
        page(card).expanded = q || only ? any : i === 0;
      });
    };
    search.addEventListener("input", () => win.setTimeout(filter, 0));
    button.addEventListener("click", () => {
      only = !only;
      button.setAttribute("aria-pressed", String(only));
      mark();
      filter();
    });
    // A shortcut changed, cleared or reset: the conflicts again.
    let soon = 0;
    new win.MutationObserver(() => {
      win.clearTimeout(soon);
      soon = win.setTimeout(() => {
        mark();
        if (only) filter();
      }, 150);
    }).observe(table, { subtree: true, childList: true, attributes: true, attributeFilter: ["value"] });
    // (The page sets a shortcut's text as a property, unseen by the
    // observer: again after a click or key on the table.)
    const later = () => {
      win.setTimeout(mark, 300);
      win.setTimeout(mark, 1200);
    };
    table.addEventListener("click", later, true);
    table.addEventListener("keyup", later, true);
    // (The page fills in each shortcut a moment after its row.)
    for (const ms of [0, 400, 1200, 3000]) win.setTimeout(mark, ms);
    this.filter = (q, on) => {
      page(search).value = q;
      search.dispatchEvent(new win.Event("input", { bubbles: true }));
      only = on;
      button.setAttribute("aria-pressed", String(only));
      mark();
      filter();
    };
  }

  // (tools/checks: a search, Conflicts on or off, and what shows.)
  receiveMessage(msg) {
    if (msg.name !== "query" || !this.filter) return null;
    this.filter(msg.data?.q ?? "", !!msg.data?.only);
    const doc = this.document;
    return {
      button: doc.getElementById("zenith-conflicts")?.textContent,
      shown: [...doc.querySelectorAll("#table .key:not([hidden])")].map(r => `${r.dataset.label}=${page(r.querySelector(".currentShortcut"))?.value}`),
      notes: [...doc.querySelectorAll(".key:not([hidden]) .zenith-conflict")].map(n => `${n.closest(".key").dataset.label}: ${n.textContent}`),
    };
  }
}

// Which shortcut of each group runs: the Shell's (it hears keys before
// Firefox does, while Zenith Shell's keys are on), else the first of
// Firefox's that's on, in the order Firefox walks them (the window's).
export class ZenithKeyboardParent extends JSWindowActorParent {
  receiveMessage(msg) {
    if (msg.name !== "winners") return null;
    const win = this.browsingContext?.topChromeWindow ?? Services.wm.getMostRecentWindow("navigator:browser");
    const doc = win?.document, shell = Services.prefs.getBoolPref("zenith.shell.keys", true);
    return (msg.data ?? []).map(ids => {
      const own = shell && ids.find(id => id.startsWith("zenith-shell-key-"));
      if (own) return own;
      const keys = ids.map(id => [id, doc?.getElementById(id)]).filter(([, k]) => k && k.getAttribute("disabled") !== "true");
      keys.sort(([, a], [, b]) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
      return keys[0]?.[0] ?? null;
    });
  }
}
