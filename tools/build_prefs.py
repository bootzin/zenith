"""Generate each Zenith mod's preferences.json from one readable table.

Zen shows these in Settings > Zen Mods > (mod) > gear, in this order.
Conventions (see DESIGN.md, "How the settings work"):
  - The first entry of each area is its preset.
  - tri() is an override dropdown whose blank state means "Follow preset".
  - Labels starting with "Extra:" are optional ideas that start off.
  - Dropdowns have no defaultValue, so a blank pref means "use the default";
    the placeholder says what that default is.

Usage: python build_prefs.py <zenith root>
"""
import json
import sys
from pathlib import Path


def dropdown(prop, label, default_label, *options):
    return {
        "property": prop,
        "label": label,
        "type": "dropdown",
        "placeholder": f"Default ({default_label})",
        "options": [{"label": l, "value": v} for l, v in options],
    }


def px(entry, lo, hi, end=None):
    """A size in pixels: any whole number from lo to hi on Zenith's sliders
    (the listed choices are Sine's). `end`: a last stop past hi, as
    (label, value), say ("Fully round", "999")."""
    entry["zenithRange"] = {"min": lo, "max": hi, **({"end": {"label": end[0], "value": end[1]}} if end else {})}
    return entry


def tri(prop, label):
    return {
        "property": prop,
        "label": label,
        "type": "dropdown",
        "placeholder": "Follow preset",
        "options": [{"label": "On", "value": "on"}, {"label": "Off", "value": "off"}],
    }


def text(prop, label, placeholder):
    return {"property": prop, "label": label, "type": "string", "placeholder": placeholder}


def sites(prop, label, placeholder):
    """A list of sites, kept as one comma-separated text setting (Sine shows
    the text; Zenith's own settings page shows a list to add to and take
    from)."""
    return {"property": prop, "label": label, "type": "string", "placeholder": "example.com, another.site", "zenithList": placeholder}


def modules(prop, label):
    """A bar's modules, kept as one text setting (start | middle | end, each
    a comma-separated list, as waybar's modules-left, -center, -right): Sine
    shows the text; Zenith's own settings page an editor to add, drag and
    take away."""
    return {"property": prop, "label": label, "type": "string", "placeholder": "launcher,spaces|title|clock", "zenithModules": True}


def keymap(prop, label):
    """Zenith Shell's keys, kept as one text setting of the changes from the
    defaults (Sine shows the text; Zenith's own settings page shows every
    key with a button to press a new one)."""
    return {"property": prop, "label": label, "type": "string", "placeholder": "focus-left=Alt+KeyH, …", "zenithKeys": True}


def checkbox(prop, label, default=None):
    entry = {"property": prop, "label": label, "type": "checkbox"}
    if default is not None:
        entry["defaultValue"] = default
    return entry


# --- Dependencies ------------------------------------------------------------
# when() marks a setting that only matters while others have certain values.
# It's written in Sine's own "conditions" format, so Sine hides the setting
# when it doesn't apply; Zen ignores the extra fields, and Zenith Plus's
# settings helper greys the setting out there instead, with the reason.
# (Sine reads unset dropdowns as "" and unset tick boxes as false.)

def IF(prop, value):
    return {"if": {"property": prop, "value": value}}


def NOT(prop, value):
    return {"not": {"property": prop, "value": value}}


def ANY(*conds):
    return {"conditions": list(conds), "operator": "OR"}


def ALL(*conds):
    return {"conditions": list(conds), "operator": "AND"}


# The bar is on (Settings › Bar): anything but off.
def _bar_on():
    return ANY(*[IF(f"zenith.bar.{e}", "on") for e in ("top", "bottom", "left", "right")])


def when(entry, why, *conds):
    entry["conditions"] = list(conds)
    entry["operator"] = "AND"
    entry["zenithWhy"] = why
    return entry


BAR_ON = _bar_on()
PEEK_ON = IF("zenith.peek.enabled", True)
MOTION_ON = NOT("zenith.motion.preset", "off")


def only_on(entry, os, why):
    """A setting for one platform (Services.appinfo.OS: WINNT, Darwin, Linux);
    the settings helper greys it out elsewhere, saying why."""
    entry["zenithPlatform"] = os
    entry["zenithWhy"] = why
    return entry


def script(entry):
    # Read by the Zenith Plus scripts (and maybe its CSS).
    entry["usedBy"] = "zenith-plus"
    return entry


MODS = {
    "core": [
        dropdown("zenith.core.density", "Density", "Tight",
                 ("Tight", "tight"), ("Compact", "compact"),
                 ("Cozy", "cozy")),
        dropdown("zenith.core.scale", "Screen scale", "Auto by window width",
                 ("Auto by window width", "auto"), ("Small screen", "small"),
                 ("Medium screen", "medium"), ("Large screen", "large")),
        dropdown("zenith.core.accent", "Accent colour", "Workspace colour",
                 ("Workspace colour", "workspace"), ("Lavender", "lavender"), ("Blue", "blue"),
                 ("Teal", "teal"), ("Green", "green"), ("Amber", "amber"), ("Orange", "orange"),
                 ("Red", "red"), ("Pink", "pink"), ("Grey", "grey")),
        dropdown("zenith.core.corners", "Corners on panels and tabs", "Soft",
                 ("Square", "square"), ("Soft", "soft"), ("Round", "round")),
        dropdown("zenith.core.pills", "Pills and badges", "Round",
                 ("Round", "round"), ("The panels' corners", "match")),
        dropdown("zenith.core.glass", "Frost: how much see-through panels blur what is behind", "Subtle",
                 ("Off", "off"), ("Subtle", "subtle"), ("Strong", "strong")),
        dropdown("zenith.core.glass-edge", "Glass edge", "None",
                 ("None", "off"), ("Shine", "shine"), ("Liquid", "liquid")),
        dropdown("zenith.core.window-transparency", "Window transparency", "Airy",
                 ("Solid", "solid"), ("Dense", "dense"), ("Balanced", "balanced"),
                 ("Airy", "airy"), ("Sheer", "sheer"), ("Glass", "glass")),
        dropdown("zenith.core.floating-sidebar", "Sidebar", "See-through",
                 ("See-through", "glass"), ("Solid", "solid"),
                 ("Zen's own", "zen")),
        dropdown("zenith.core.page", "Page frame", "Flush and square",
                 ("Flush and square", "flush"), ("Rounded with a slim gap", "flush-round"), ("Zen default", "zen")),
        checkbox("zen.tabs.vertical.right-side", "Sidebar on the right (Zen setting)"),
        checkbox("zen.view.hide-window-controls", "Window buttons only when hovering the top edge (Zen setting)"),
    ],
    "edges": [
        dropdown("zenith.edges.preset", "Preset", "Full",
                 ("Off", "off"), ("Quiet", "quiet"), ("Full", "full")),
        dropdown("zenith.edges.thickness", "Edge thickness", "2px (3px on screens over 2200px wide)",
                 ("2px (3px on screens over 2200px wide)", "auto"), ("1px", "1"), ("2px", "2"), ("3px", "3")),
        tri("zenith.edges.load", "Load edge (top)"),
        tri("zenith.edges.download", "Download progress (bottom)"),
        tri("zenith.edges.container", "Container colour (left)"),
        when(dropdown("zenith.edges.container-style", "Container line style", "Straight",
                      ("Straight", "straight"), ("Wrap the corners", "wrap"),
                      ("Short bar", "inset")),
             "Container colour is off",
             ANY(IF("zenith.edges.container", "on"),
                 ALL(IF("zenith.edges.container", ""),
                     ANY(IF("zenith.edges.preset", ""), IF("zenith.edges.preset", "full"))))),
        tri("zenith.edges.sharing", "Red edges while camera, mic or screen is shared"),
        tri("zenith.edges.private", "Private window frame"),
        when(dropdown("zenith.edges.private-colour", "Private frame colour", "Purple",
                      ("Purple", "purple"), ("Accent", "accent"), ("Blue", "blue"), ("Teal", "teal"),
                      ("Green", "green"), ("Orange", "orange"), ("Red", "red"), ("Pink", "pink")),
             "Private window frame is off",
             ANY(IF("zenith.edges.private", "on"),
                 ALL(IF("zenith.edges.private", ""), NOT("zenith.edges.preset", "off")))),
        tri("zenith.edges.unfocused", "Fade edges when the window is in the background"),
        tri("zenith.edges.muted", "Extra: muted marker"),
        tri("zenith.edges.insecure", "Amber top edge on not-secure (HTTP) pages"),
        tri("zenith.edges.focus-border", "Extra: accent frame while the window is focused"),
    ],
    "tabs": [
        dropdown("zenith.tabs.preset", "Preset", "Informative",
                 ("Plain", "plain"), ("Informative", "informative"), ("Everything", "everything")),
        dropdown("zenith.tabs.reveal", "Revealed sidebar", "Overlay",
                 ("Overlay", "overlay"), ("Push the page", "push"), ("Dim", "dim")),
        tri("zenith.tabs.close-hover", "Close button only on hover"),
        dropdown("zenith.tabs.unloaded", "Sleeping tabs", "Grey and dim",
                 ("Grey and dim", "grey"), ("Italic title", "italic"), ("Hide favicon", "nofavicon"),
                 ("No change", "off")),
        tri("zenith.tabs.attention", "Attention dots"),
        tri("zenith.tabs.pin-mark", "Pin mark on pinned tabs"),
        tri("zenith.tabs.folder-activity", "Folder activity dot"),
        dropdown("zenith.tabs.container", "Container stripe", "Subtle",
                 ("Off", "off"), ("Subtle", "subtle"), ("Strong", "strong")),
        tri("zenith.tabs.split-vertical", "Vertical split-view groups"),
        checkbox("zen.tabs.open-pinned-in-new-tab", "Pinned tabs open other sites in a new tab"),
        tri("zenith.tabs.audio-wave", "Audio wave behind playing tabs"),
        tri("zenith.tabs.mini-player", "Slim media controls"),
        dropdown("zenith.tabs.reveal-delay", "Extra: sidebar reveal delay", "No delay",
                 ("No delay", "0"), ("100ms", "100"), ("200ms", "200"), ("300ms", "300"), ("500ms", "500")),
        tri("zenith.tabs.hover-mute", "Extra: hover a playing tab's icon to mute"),
        tri("zenith.tabs.pinned-drift", "Extra: mark pinned tabs that left their page"),
        {"property": "zenith.tabs.numbers", "label": "Numbered tabs", "type": "dropdown",
         "placeholder": "Follow preset (Always with Everything, otherwise Off)",
         "options": [{"label": "Off", "value": "off"}, {"label": "Always", "value": "on"},
                     {"label": "While holding Ctrl (needs Zenith Plus)", "value": "ctrl"}]},
        tri("zenith.tabs.lowercase", "Extra: lowercase mode"),
        tri("zenith.tabs.badge-only", "Extra: extension buttons only when they show a badge"),
    ],
    "urlbar": [
        dropdown("zenith.urlbar.preset", "Preset", "Spotlight",
                 ("Zen default", "zen"), ("Spotlight", "spotlight"), ("Top", "top")),
        when(dropdown("zenith.urlbar.results", "Results layout", "Dense list",
                      ("Dense list", "dense"), ("Zen list", "list"), ("Tiles for top sites", "tiles")),
             "The URL bar preset is Zen default",
             NOT("zenith.urlbar.preset", "zen")),
        tri("zenith.urlbar.mono", "Extra: monospace URLs"),
    ],
    "panels": [
        dropdown("zenith.panels.preset", "Preset", "Zenith",
                 ("Zen default", "zen"), ("Zenith", "zenith"), ("Zenith with compact menus", "compact")),
        dropdown("zenith.panels.findbar", "Find bar", "Bottom",
                 ("Zen default", "off"), ("Bottom", "bottom"), ("Top", "top")),
        dropdown("zenith.panels.history", "Library panel (Ctrl+H)", "Floating card",
                 ("Zen default", "off"), ("Floating card", "card")),
        dropdown("zenith.panels.pip", "Picture-in-picture controls", "Glass",
                 ("Glass", "zenith"), ("Firefox default", "firefox")),
        dropdown("zenith.panels.status-delay", "Link URL pill delay", "300ms",
                 ("Instant", "0"), ("150ms", "150"), ("300ms", "300"), ("500ms", "500"), ("800ms", "800")),
        tri("zenith.panels.glance", "Extra: Glance as a lifted card"),
        dropdown("zenith.panels.split", "Split view", "Tiling gaps",
                 ("Hairlines", "hairlines"), ("Tiling gaps", "gaps"), ("Zen default", "zen")),
        when(px(dropdown("zenith.panels.gap", "Tiling gap size", "6px",
                         ("2px", "2"), ("4px", "4"), ("6px", "6"), ("8px", "8"), ("12px", "12"),
                         ("16px", "16"), ("24px", "24")), 0, 32),
             "Only with Split view: Tiling gaps",
             ANY(IF("zenith.panels.split", "gaps"),
                 ALL(IF("zenith.panels.split", ""), NOT("zenith.panels.preset", "zen")))),
        dropdown("zenith.panels.tile-focus", "The tile you're on (split view)", "As Zen draws it",
                 ("As Zen draws it", "zen"), ("An accent border", "accent"),
                 ("A two-colour gradient border (Hyprland)", "gradient"), ("A thick border (i3)", "thick"), ("No mark", "off")),
        dropdown("zenith.panels.tile-dim", "The other tiles (split view)", "Not dimmed",
                 ("Not dimmed", "keep"), ("Dimmed", "dim")),
        dropdown("zenith.panels.notifications", "Notifications", "dunst cards",
                 ("Zen default", "zen"), ("Small toasts", "small"), ("dunst cards", "dunst")),
        tri("zenith.panels.compact-menus", "Compact menus"),
        tri("zenith.panels.menu-icons", "Extra: icons on the most used menu items"),
        dropdown("zenith.panels.tab-preview", "Tab previews (Firefox's card when you rest on a tab)", "Zenith",
                 ("Zenith", "zenith"), ("Firefox's own", "firefox")),
    ],
    "motion": [
        dropdown("zenith.motion.preset", "Preset", "Quick",
                 ("Off", "off"), ("Quick", "quick"), ("Smooth", "smooth")),
        when(dropdown("zenith.motion.reduced", "When the system asks for less motion", "Keep Zenith's motion",
                      ("Keep Zenith's motion", "zenith"), ("Follow the system", "follow")),
             "Zenith Plus keeps everything animated",
             NOT("zenith.plus.animate-zen", True)),
        when(dropdown("zenith.motion.easing", "Easing", "Standard (a soft start, a long landing)",
                      ("Standard (a soft start, a long landing)", "standard"), ("Spring (settles without a bounce)", "spring"),
                      ("Bouncy (a small overshoot)", "bouncy"), ("Snappy (fast, then a gentle stop)", "snappy"),
                      ("Decelerate (quick start, slow end)", "decelerate"), ("Gentle (eases in and out)", "gentle"),
                      ("Back (overshoots, then comes back)", "back"), ("Hyprland's (0.05, 0.9, 0.1, 1.05)", "hyprland"),
                      ("Elastic (wobbles into place)", "elastic"), ("Linear (one speed)", "linear")),
             "Motion is off", MOTION_ON),
        when(dropdown("zenith.motion.speed", "Speed", "Normal (1×)",
                      ("Twice as fast (0.5×)", "50"), ("Faster (0.75×)", "75"), ("Normal (1×)", "100"),
                      ("Slower (1.25×)", "125"), ("Slow (1.5×)", "150"), ("Half speed (2×)", "200")),
             "Motion is off", MOTION_ON),
        when(dropdown("zenith.motion.tab-switch", "Tab switch", "Instant",
                      ("Instant", "instant"), ("Crossfade", "fade")),
             "Motion is off", MOTION_ON),
        when(tri("zenith.motion.swipe", "Swipe back/forward animation"), "Motion is off", MOTION_ON),
        when(tri("zenith.motion.swipe-round", "Extra: round and lift the page while swiping"),
             "Swipe animation is off", MOTION_ON, NOT("zenith.motion.swipe", "off")),
    ],
    # Zenith Plus: settings for the features that need the Zenith Plus scripts.
    # Each one makes sense on its own; the settings page greys out options
    # that another setting makes irrelevant (plus/scripts/zenith-settings).
    "plus": [
        script(checkbox("zenith.peek.enabled", "Peek: Alt+Q, or Shift+Enter in the URL bar (type ? in Peek to edit prefixes)", True)),
        when(script(dropdown("zenith.peek.behind", "The page behind a Peek", "Not faded",
                             ("Not faded", "keep"), ("Faded, like Glance", "fade"))),
             "Peek is off", PEEK_ON),
        when(script(dropdown("zenith.peek.engine", "Peek search engine", "Google",
                             ("Google", "google"), ("Google AI Mode", "google-ai"),
                             ("Google web results", "google-web"), ("DuckDuckGo", "duckduckgo"),
                             ("Kagi", "kagi"), ("Bing", "bing"))),
             "Peek is off, or your custom search URL is used instead",
             PEEK_ON, IF("zenith.peek.custom-engine", "")),
        when(script(text("zenith.peek.custom-engine", "Peek custom search URL, used instead of the engine",
                         "https://example.com/search?q=%s")),
             "Peek is off", PEEK_ON),
        when(script(checkbox("zenith.peek.instant", "Peek instant answers: maths, units and time zones", True)),
             "Peek is off", PEEK_ON),
        when(script(checkbox("zenith.peek.web-cards",
                             "Peek answers from the web: currency ($), definitions (d), weather (wt)", True)),
             "Peek is off", PEEK_ON),
        when(script(dropdown("zenith.peek.units", "Peek weather units", "Automatic",
                             ("Automatic", "auto"), ("Metric", "metric"),
                             ("Imperial", "imperial"))),
             "Peek or its answers from the web are off", PEEK_ON, IF("zenith.peek.web-cards", True)),
        when(script(dropdown("zenith.peek.weather-history", "Peek weather history (wt on its own)", "3 recent places",
                             ("Off", "0"), ("1 recent place", "1"), ("2 recent places", "2"), ("3 recent places", "3"),
                             ("4 recent places", "4"), ("5 recent places", "5"))),
             "Peek or its answers from the web are off", PEEK_ON, IF("zenith.peek.web-cards", True)),
        when(script(dropdown("zenith.peek.pomodoro", "Peek pomodoro (type pomo)", "25 min focus, 5 min break, 4 rounds",
                             ("25 min focus, 5 min break, 4 rounds", "25-5-4"),
                             ("50 min focus, 10 min break, 3 rounds", "50-10-3"),
                             ("15 min focus, 3 min break, 4 rounds", "15-3-4"))),
             "Peek is off", PEEK_ON),
        only_on(script(dropdown("zenith.plus.material-windows", "Windows: window material", "Wallpaper",
                                ("Acrylic", "acrylic"), ("Mica", "mica"), ("Mica Alt", "mica-alt"),
                                ("Automatic", "auto"), ("Zen's own", "zen"), ("None", "off"))),
                "WINNT", "Only on Windows"),
        only_on(when(script(dropdown("zenith.plus.wallpaper-source", "Windows: the wallpaper behind Zen", "Windows' own (as if see-through)",
                                     ("Windows' own (as if see-through)", "desktop"), ("A picture of your own", "own"))),
                     "Only with Window material: Wallpaper", IF("zenith.plus.material-windows", "")),
                "WINNT", "Only on Windows"),
        script(dropdown("zenith.plus.ink", "Sidebar text", "Readable on what's behind it",
                        ("Readable on what's behind it", "auto"), ("As Zen decides", "zen"))),
        only_on(script(dropdown("zenith.plus.material-macos", "macOS: window material", "HUD",
                                ("Full-screen UI", "fullscreen"), ("Popover", "popover"),
                                ("Menu", "menu"), ("Tooltip", "tooltip"), ("Header", "header"),
                                ("Under the window", "under"), ("None", "off"))),
                "Darwin", "Only on macOS"),
        only_on(script(dropdown("zenith.plus.material-linux", "Linux: see-through window (restart Zen)", "Off",
                                ("On", "on"))),
                "Linux", "Only on Linux"),
        script(checkbox("zenith.plus.see-through-pages",
                        "See-through Zen pages: Settings, Add-ons and other about: pages show the glass behind", False)),
        script(dropdown("zenith.plus.scroll", "Scroll feel (mouse wheel and keys)", "Zen's own",
                        ("Instant", "instant"), ("Quick", "quick"), ("Smooth", "smooth"), ("macOS-like", "glide"))),
        script(checkbox("zenith.plus.switcher", "Switcher: Alt+W jumps to any tab, folder or space; : runs commands", True)),
        when(script(dropdown("zenith.plus.switcher-scope", "Switcher finds tabs in", "Every space",
                             ("Every space", "all"), ("This space only", "here"))),
             "The switcher is off", IF("zenith.plus.switcher", True)),
        when(script(dropdown("zenith.plus.switcher-peek", "Peek in the switcher", "Last, and first when nothing else matches",
                             ("Last, and first when nothing else matches", "fallback"), ("Off", "off"))),
             "The switcher is off", IF("zenith.plus.switcher", True)),
        when(script(checkbox("zenith.plus.switcher-colon", ": anywhere you aren't typing opens the switcher for a command", True)),
             "The switcher is off", IF("zenith.plus.switcher", True)),
        script(dropdown("zenith.plus.external-links", "Links from other apps", "Where Zen's Space routing sends them",
                        ("Where Zen's Space routing sends them", "zen"), ("Ask when no Space routing rule matches", "ask"))),
        script(dropdown("zenith.plus.routing-in", "Space routing opens in", "Zen's Library",
                        ("Zen's Library", "library"), ("A popup over the page", "popup"))),
        script(dropdown("zenith.plus.blend", "Extra: blend with the page (the glass takes the page's colour)", "Off",
                        ("Off", "off"), ("On", "on"))),
        script(checkbox("zenith.plus.tab-manager", "Tab manager on Alt+Shift+T: every space's tabs, tidying up, rules", True)),
        script(dropdown("zenith.plus.tabs-auto-sleep", "Put tabs to sleep on their own", "Never",
                        ("Never", "off"), ("After 15 minutes", "15"), ("After 30 minutes", "30"), ("After an hour", "60"),
                        ("After 2 hours", "120"), ("After 4 hours", "240"))),
        script(dropdown("zenith.plus.tabs-auto-close", "Close loose tabs on their own", "Never",
                        ("Never", "off"), ("After a day", "1"), ("After 3 days", "3"), ("After a week", "7"),
                        ("After 2 weeks", "14"), ("After a month", "30"))),
        when(script(dropdown("zenith.plus.palette-spaces", "Which spaces a palette colours", "Every space",
                             ("Every space", "all"), ("The space you're in", "current"))),
             "Only with a palette", ALL(NOT("zenith.palette", ""), NOT("zenith.palette", "own"))),
        script(dropdown("zenith.plus.space-colour", "Space colour in the glass", "Its gradient",
                        ("Its gradient", "gradient"), ("One tint", "tint"))),
        script(dropdown("zenith.plus.colour-strength", "Space colour strength", "Medium",
                        ("Zen's own (the space's opacity)", "zen"), ("Medium", "medium"), ("Strong", "strong"))),
        script(dropdown("zenith.plus.unpinned-groups", "Groups that don't pin", "Zen's folders, set per folder",
                        ("Zen's folders, set per folder", "folders"), ("Off", "off"))),
        script(dropdown("zenith.plus.ctrl-tab", "Ctrl+Tab", "In order",
                        ("In order", "order"), ("In order, with pictures", "pictures"),
                        ("Recently used, with pictures (like Alt+Tab)", "recent"))),
        script(dropdown("zenith.plus.bookmarks-bar", "Bookmarks bar (when it's on)", "Zen's own, with the window buttons",
                        ("Zen's own, with the window buttons", "zen"), ("Above the page", "above"),
                        ("Over the page, on hover", "hover"))),
        script(dropdown("zenith.plus.bookmarks-import", "Import bookmarks button on the bar", "Hidden",
                        ("Hidden", "hidden"), ("Shown", "shown"))),
        script(dropdown("zenith.plus.bookmarks-look", "Bookmarks (Ctrl+B)", "Like the tab list",
                        ("Like the tab list", "list"), ("Tiles", "tiles"), ("Firefox's tree, restyled", "firefox"))),
        script(dropdown("zenith.plus.bookmarks-place", "Where Ctrl+B opens them", "Over the page, across from the sidebar",
                        ("Over the page, across from the sidebar", "float"), ("Across from the sidebar, the page makes room", "far"),
                        ("Beside the sidebar", "near"))),
        script(checkbox("zenith.plus.bookmarks-space-first", "This space's bookmarks first", True)),
        script(checkbox("zenith.plus.bookmarks-library", "Bookmarks in Zen's Library", True)),
        script(dropdown("zenith.plus.startpage", "Start page: a clock, search and your bookmarks", "Off",
                        ("Off", "off"), ("The home page", "on"), ("Home page and new tabs", "newtab"))),
        when(script(checkbox("zenith.plus.startpage-weather", "The weather on the start page", False)),
             "The start page is off", ANY(IF("zenith.plus.startpage", "on"), IF("zenith.plus.startpage", "newtab"))),
        when(script(checkbox("zenith.plus.startpage-weather-history", "With the places you looked up in Peek", True)),
             "The start page's weather is off", IF("zenith.plus.startpage-weather", True)),
        when(script(checkbox("zenith.plus.startpage-bookmarks", "Your bookmarks on the start page", True)),
             "The start page is off", ANY(IF("zenith.plus.startpage", "on"), IF("zenith.plus.startpage", "newtab"))),
        when(script(checkbox("zenith.plus.startpage-top", "Your most visited sites on the start page", False)),
             "The start page is off", ANY(IF("zenith.plus.startpage", "on"), IF("zenith.plus.startpage", "newtab"))),
        script(checkbox("zenith.plus.float-tab", "Float a tab on Alt+Shift+F (or its right-click menu): it carries on in a small float", True)),
        when(script(dropdown("zenith.plus.float-above", "A floating tab stays above", "Its Zen window only",
                             ("Its Zen window only", "zen"), ("Every app", "all"))),
             "Float a tab is off", IF("zenith.plus.float-tab", True)),
        script(checkbox("zenith.plus.split-solo", "Alt+F: the pane you're on fills a split view; Alt+F again, the split as it was", True)),
        script(checkbox("zenith.plus.link-hints", "Link hints on Alt+; (the key right of L): letters on every link, type them to follow it (Alt+Shift+;: in a new tab)", True)),
        # Bars on each edge (BAR_ON: see _bar_on), a layout preset that sets
        # them, and where the sidebar is.
        script(dropdown("zenith.bar.layout", "Bar layout", "No bar",
                        ("No bar", "zen"), ("A top bar", "top"), ("Top and bottom", "split"), ("A taskbar", "taskbar"),
                        ("A rail", "rail"), ("Minimal", "minimal"))),
        script(dropdown("zenith.bar.top", "A bar at the top", "None", ("None", "off"), ("On", "on"))),
        when(script(modules("zenith.bar.top.modules", "What the top bar shows")),
             "There's no bar at the top", IF("zenith.bar.top", "on")),
        when(script(dropdown("zenith.bar.display-top", "How the top bar shows", "Takes its room",
                             ("Takes its room", "reserved"), ("Over the page", "overlay"), ("Hides until the pointer reaches it", "hide"))),
             "There's no bar at the top", IF("zenith.bar.top", "on")),
        script(dropdown("zenith.bar.bottom", "A bar at the bottom", "None", ("None", "off"), ("On", "on"))),
        when(script(modules("zenith.bar.bottom.modules", "What the bottom bar shows")),
             "There's no bar at the bottom", IF("zenith.bar.bottom", "on")),
        when(script(dropdown("zenith.bar.display-bottom", "How the bottom bar shows", "Takes its room",
                             ("Takes its room", "reserved"), ("Over the page", "overlay"), ("Hides until the pointer reaches it", "hide"))),
             "There's no bar at the bottom", IF("zenith.bar.bottom", "on")),
        script(dropdown("zenith.bar.left", "A bar on the left", "None", ("None", "off"), ("On", "on"))),
        when(script(modules("zenith.bar.left.modules", "What the left bar shows")),
             "There's no bar on the left", IF("zenith.bar.left", "on")),
        when(script(dropdown("zenith.bar.display-left", "How the left bar shows", "Takes its room",
                             ("Takes its room", "reserved"), ("Over the page", "overlay"), ("Hides until the pointer reaches it", "hide"))),
             "There's no bar on the left", IF("zenith.bar.left", "on")),
        script(dropdown("zenith.bar.right", "A bar on the right", "None", ("None", "off"), ("On", "on"))),
        when(script(modules("zenith.bar.right.modules", "What the right bar shows")),
             "There's no bar on the right", IF("zenith.bar.right", "on")),
        when(script(dropdown("zenith.bar.display-right", "How the right bar shows", "Takes its room",
                             ("Takes its room", "reserved"), ("Over the page", "overlay"), ("Hides until the pointer reaches it", "hide"))),
             "There's no bar on the right", IF("zenith.bar.right", "on")),
        when(script(dropdown("zenith.bar.fullscreen", "Bars in full screen (F11)", "Hidden until the pointer reaches them",
                             ("Hidden until the pointer reaches them", "hide"), ("Over the page", "overlay"), ("Shown as usual", "keep"))),
             "The bar is off", BAR_ON),
        script(dropdown("zenith.sidebar", "The sidebar", "On hover (Zen's compact mode)",
                        ("Shown", "shown"), ("On hover (Zen's compact mode)", "hover"), ("Hidden (tabs in a bar)", "hidden"))),
        when(script(dropdown("zenith.bar.side-width", "Bars on the left or right", "A rail of icons",
                             ("A rail of icons", "rail"), ("With titles", "wide"))),
             "There's no bar on the left or right", ANY(IF("zenith.bar.left", "on"), IF("zenith.bar.right", "on"))),
        when(script(px(dropdown("zenith.bar.rail-px", "A rail's width", "44px",
                                ("36px", "36"), ("44px", "44"), ("52px", "52"), ("60px", "60")), 28, 80)),
             "Side bars have titles (or there's none)",
             ALL(ANY(IF("zenith.bar.left", "on"), IF("zenith.bar.right", "on")), NOT("zenith.bar.side-width", "wide"))),
        when(script(px(dropdown("zenith.bar.wide-px", "A side bar's width with titles", "210px",
                                ("180px", "180"), ("210px", "210"), ("240px", "240"), ("280px", "280"), ("320px", "320")), 140, 400)),
             "Side bars are a rail (or there's none)",
             ALL(ANY(IF("zenith.bar.left", "on"), IF("zenith.bar.right", "on")), IF("zenith.bar.side-width", "wide"))),
        when(script(dropdown("zenith.bar.side-rows", "Small modules on a side bar with titles", "Each a row with its name",
                             ("Each a row with its name", "labels"), ("Icons side by side", "icons"))),
             "Side bars are a rail (or there's none)", ALL(ANY(IF("zenith.bar.left", "on"), IF("zenith.bar.right", "on")), IF("zenith.bar.side-width", "wide"))),
        *[when(script(e), "The bar is off", BAR_ON) for e in (
            dropdown("zenith.bar.style", "The bar's look", "Islands (waybar)",
                     ("Islands (waybar)", "islands"), ("Floating (one rounded bar)", "floating"),
                     ("Docked (polybar)", "docked"), ("Powerline", "powerline"), ("Text (dwm)", "text")),
            px(dropdown("zenith.bar.size", "The bar's thickness", "30px",
                        ("20px", "20"), ("24px", "24"), ("28px", "28"), ("30px", "30"), ("32px", "32"), ("36px", "36"),
                        ("40px", "40"), ("44px", "44"), ("48px", "48")), 18, 64),
            dropdown("zenith.bar.length", "The bar's length", "The whole edge",
                     ("The whole edge", "full"), ("Only as long as its modules", "fit"), ("80% of the edge", "80"), ("60% of the edge", "60")),
            px(dropdown("zenith.bar.margin", "Space around the bar", "None",
                        ("None", "0"), ("2px", "2"), ("4px", "4"), ("8px", "8"), ("12px", "12"), ("16px", "16")), 0, 32),
            px(dropdown("zenith.bar.corners", "The bar's corners", "Square",
                        ("Square", "0"), ("6px", "6"), ("12px", "12"), ("18px", "18"), ("Fully round", "999")), 0, 24, ("Fully round", "999")),
            dropdown("zenith.bar.opacity", "The bar's background", "Airy (66%)",
                     ("Solid (100%)", "100"), ("Dense (92%)", "92"), ("Balanced (82%)", "82"), ("Airy (66%)", "66"),
                     ("Sheer (46%)", "46"), ("Glass (28%)", "28"), ("None (0%)", "0")),
            px(dropdown("zenith.bar.module-corners", "The modules' corners", "8px",
                        ("Square", "0"), ("4px", "4"), ("8px", "8"), ("12px", "12"), ("Pills", "999")), 0, 16, ("Pills", "999")),
            px(dropdown("zenith.bar.spacing", "Space between modules", "4px",
                        ("None", "0"), ("2px", "2"), ("4px", "4"), ("6px", "6"), ("8px", "8"), ("12px", "12")), 0, 24),
            dropdown("zenith.bar.border", "The bar's border", "None",
                     ("None", "off"), ("A hairline", "hairline"), ("The accent", "accent")),
            dropdown("zenith.bar.separators", "Between modules", "Nothing",
                     ("Nothing", "off"), ("A line", "line"), ("A dot", "dot")),
            text("zenith.bar.font", "The bar's font", "The browser's font"),
            dropdown("zenith.bar.icons", "The bar's icons", "Zenith's own",
                     ("Zenith's own", "svg"), ("Nerd Font glyphs", "nerd"), ("Text", "text")),
            dropdown("zenith.bar.spaces", "Spaces in the bar", "Numbers",
                     ("Numbers", "numbers"), ("Names", "names"), ("Icons", "icons"), ("Dots", "dots"),
                     ("Kanji (一 二 三)", "kanji"), ("Roman numerals (I II III)", "roman")),
            dropdown("zenith.bar.spaces-look", "The space you're on, in the bar", "A pill in the accent",
                     ("A pill in the accent", "pill"), ("Boxes, yours filled (i3)", "box"), ("Underlined (polybar)", "underline"),
                     ("In the accent, nothing else", "plain")),
            dropdown("zenith.bar.colors", "How the bar's modules are coloured", "One accent for what's active",
                     ("One accent for what's active", "mono"), ("Each module its own colour (waybar)", "text"),
                     ("Each module a block of its own colour", "blocks"), ("Each module underlined in its colour (polybar)", "underline")),
            dropdown("zenith.bar.title", "The tab you're on, in the bar", "Its title",
                     ("Its title", "title"), ("The site, then the title", "site")),
            dropdown("zenith.bar.clock", "The bar's clock", "14:05",
                     ("14:05", "hm"), ("14:05 | 22.10", "hm-date"), ("Thu 22 Oct 14:05", "dhm"), ("2026-10-22 14:05", "iso"),
                     ("14:05:09 (wakes each second)", "hms"), ("2:05 PM", "12h"), ("No clock", "off")),
            dropdown("zenith.bar.media-look", "What's playing, in the bar", "Play button and title",
                     ("Just a play button", "button"), ("Play button and title", "title"),
                     ("Previous, play, next and title", "detailed")),
            checkbox("zenith.bar.downloads-always", "Downloads always in the bar (not only while some are under way)", False),
            dropdown("zenith.bar.weather-place", "Weather for", "Near you (by your connection)",
                     ("Near you (by your connection)", "near"), ("Peek's last weather place", "peek")),
            dropdown("zenith.bar.tab-look", "Tabs in the bar", "Icons, the current one with its title",
                     ("Icons, the current one with its title", "current"), ("Icons only", "icons"),
                     ("Icon and short title", "titles"),
                     ("Icon and short title while they fit, then fewer titles", "fit"), ("Numbers (i3)", "numbers")),
            dropdown("zenith.bar.marker", "The marker on the tab and space you're on", "The tab's container (else the space's colour)",
                     ("The tab's container (else the space's colour)", "container"), ("The space's colour", "space"),
                     ("The theme's accent", "accent")),
            dropdown("zenith.bar.media-hover", "Hovering what's playing", "Nothing",
                     ("Nothing", "off"), ("A mini player", "player")),
            dropdown("zenith.bar.tab-marks", "Marks on a bar's tabs", "The sidebar's marks (essential, pinned, folder, sound, attention)",
                     ("The sidebar's marks (essential, pinned, folder, sound, attention)", "on"), ("None", "off")),
            dropdown("zenith.bar.media-pick", "Which source the bar shows", "The newest playing (any space)",
                     ("The newest playing (any space)", "newest"), ("Keep the one I chose", "kept")),
            dropdown("zenith.bar.tab-crowd", "Tabs that don't fit in a bar", "Titles go, then a window around the tab you're on",
                     ("Titles go, then a window around the tab you're on", "window"), ("Shrink, as Chrome's (then scroll)", "shrink"),
                     ("Past a count, only the tab you're on", "title")),
            dropdown("zenith.bar.tab-crowd-count", "The count", "15 tabs",
                     ("10 tabs", "10"), ("15 tabs", "15"), ("20 tabs", "20"), ("30 tabs", "30")),
            checkbox("zenith.bar.tab-awake", "Only awake tabs in a bar (sleeping ones in its list)", False),
            dropdown("zenith.bar.tab-scroll", "The tab you're on, in a bar", "Kept in view",
                     ("Kept in view", "nearest"), ("Kept in the middle (when there's room either side)", "centre")),
            dropdown("zenith.bar.container-hint", "Containers of the other tabs", "A line along the top",
                     ("A line along the top", "top"), ("A line along the bottom", "bottom"), ("A line on the left", "left"),
                     ("A line on the right", "right"), ("A ring around the icon", "ring"), ("The tab tinted", "tint"), ("Not shown", "off")),
            dropdown("zenith.bar.tab-preview", "Hovering a tab in a bar", "Its preview",
                     ("Its preview", "on"), ("Nothing", "off")),
            dropdown("zenith.bar.side-clock", "The clock on a side bar", "Hours over minutes, the date under when the bar's clock has one",
                     ("Hours over minutes, the date under when the bar's clock has one", "auto"), ("Hours and minutes", "hm"),
                     ("The weekday under", "weekday"), ("The seconds under (wakes each second)", "seconds"),
                     ("The date under", "date"), ("The day over the month, under", "stacked")),
            dropdown("zenith.bar.tab-align", "Tabs in the bar sit", "At the start (left or top)",
                     ("At the start (left or top)", "start"), ("In the middle", "centre"), ("At the end (right or bottom)", "end")),
            dropdown("zenith.bar.tab-wheel", "The wheel over tabs in the bar", "Scrolls them",
                     ("Scrolls them", "scroll"), ("Goes to the next or previous tab", "switch")),
        )],
        script(dropdown("zenith.dash.place", "Where the Dash opens", "At the top, in the middle",
                        ("At the top, on the left", "top-left"), ("At the top, in the middle", "top-centre"),
                        ("At the top, on the right", "top-right"), ("In the middle", "centre"),
                        ("At the bottom, on the left", "bottom-left"), ("At the bottom, in the middle", "bottom-centre"),
                        ("At the bottom, on the right", "bottom-right"))),
        script(checkbox("zenith.dash.weather", "The Dash's weather (wttr.in)", True)),
        script(checkbox("zenith.dash.downloads", "Downloads in the Dash", False)),
        script(dropdown("zenith.plus.appearance-auto", "Pages on automatic follow", "The browser (your palette, else Windows)",
                        ("The browser (your palette, else Windows)", "browser"), ("Windows", "system"))),
        script(dropdown("zenith.plus.appearance-force", "Pages set dark or light", "Recolour those that don't follow (Dark Reader's dynamic mode)",
                        ("Recolour those that don't follow (Dark Reader's dynamic mode)", "recolour"),
                        ("Invert those that don't follow (fast; Dark Reader's filter mode)", "invert"),
                        ("Every page in your palette's colours", "palette"), ("Only ask them (sites may not listen)", "off"))),
        when(script(sites("zenith.plus.appearance-skip", "Sites left alone", "Sites left alone")),
             "Pages aren't turned", ANY(IF("zenith.plus.appearance-force", ""), IF("zenith.plus.appearance-force", "invert"), IF("zenith.plus.appearance-force", "recolour"))),
        script(text("zenith.core.font", "Font", "Your system's")),
        script(dropdown("zenith.palette", "Palette", "Your own colours",
                        ("Your own colours", "own"), ("From your wallpaper", "wallpaper"), ("From pywal or winwal", "pywal"),
                        ("From wallust", "wallust"), ("Catppuccin Mocha", "catppuccin-mocha"),
                        ("Catppuccin Macchiato", "catppuccin-macchiato"), ("Catppuccin Frappé", "catppuccin-frappe"),
                        ("Catppuccin Latte", "catppuccin-latte"), ("Tokyo Night", "tokyo-night"),
                        ("Gruvbox dark", "gruvbox-dark"), ("Gruvbox light", "gruvbox-light"), ("Nord", "nord"),
                        ("Rosé Pine", "rose-pine"), ("Rosé Pine Dawn", "rose-pine-dawn"), ("Everforest", "everforest"),
                        ("Kanagawa", "kanagawa"), ("Dracula", "dracula"))),
        script(checkbox("zenith.shell.keys", "Zenith Shell: i3's keys with Alt (Alt+Shift+/ lists them)", True)),
        when(script(keymap("zenith.shell.bindings", "Shell keys")),
             "The Shell's keys are off", IF("zenith.shell.keys", True)),
        when(script(sites("zenith.shell.passthrough-sites", "Sites that keep their Alt keys", "Add a site (docs.google.com)")),
             "The Shell's keys are off", IF("zenith.shell.keys", True)),
        *[script(dropdown(f"zenith.links.{combo}", f"{keys}+click a link", default,
                          ("Zen's Glance", "glance"), ("Peek", "peek"), ("A tile beside this one", "tile"),
                          ("Little Zen (a small window of its own)", "little"),
                          ("Nothing (the page's and Firefox's own)", "nothing")))
          for combo, keys, default in (("alt", "Alt", "Zen's Glance"), ("alt-shift", "Alt+Shift", "A tile beside this one"),
                                       ("ctrl-alt", "Ctrl+Alt (or AltGr)", "Peek"),
                                       ("ctrl-shift", "Ctrl+Shift", "Nothing (the page's and Firefox's own)"))],
        script(checkbox("zenith.shell.mouse", "Alt+drag moves a tile, Alt+right-drag resizes it", True)),
        script(checkbox("zenith.shell.wheel", "Alt+wheel: the next or previous space", True)),
        script(checkbox("zenith.shell.follow-mouse", "Focus follows the mouse across tiles", False)),
        script(dropdown("zenith.shell.layout", "A space you haven't set (Alt+Y sets the one you're in)", "The layout you chose last",
                        ("The layout you chose last", "last"), ("Dwindle (Hyprland's)", "dwindle"), ("Master and stack (dwm's)", "master"),
                        ("Scroller (niri's)", "scroller"), ("Monocle (one tile at a time)", "monocle"))),
        script(dropdown("zenith.shell.master", "Master and stack", "The master on the left (dwm)",
                        ("The master on the left (dwm)", "dwm"), ("The master in the middle, the stack either side", "centred"))),
        script(dropdown("zenith.shell.master-ratio", "The master's width", "55%",
                        ("50%", "50"), ("55%", "55"), ("60%", "60"), ("65%", "65"), ("70%", "70"))),
        script(dropdown("zenith.shell.scroller-width", "A new column in the scroller", "Half the view",
                        ("A third of the view", "third"), ("Half the view", "half"), ("Two thirds", "twothirds"), ("All of it", "full"))),
        script(checkbox("zenith.shell.scroller-fill", "Columns too few to fill the view widen to fill it", True)),
        script(dropdown("zenith.shell.scroller-widths", "Alt+M's column widths", "A third, half, two thirds, the whole view",
                        ("A third, half, two thirds, the whole view", "full"), ("A third, half, two thirds (niri's)", "niri"))),
        script(dropdown("zenith.shell.scroller-focus", "Going to another column, the strip slides", "Just enough to show it",
                        ("Just enough to show it", "view"), ("Always to the middle", "centre"),
                        ("To the middle only when needed", "overflow"))),
        script(checkbox("zenith.shell.scroller-centre-lone", "A lone column in the middle", False)),
        script(dropdown("zenith.launcher.look", "The launcher's look (Alt+D, Alt+W)", "Centred",
                        ("Centred", "centred"), ("dmenu: one line across the top", "dmenu"), ("A grid of tiles", "grid"))),
        script(dropdown("zenith.rice.mode", "Settings your zenith.conf holds", "Changed here are changed in the file too",
                        ("Changed here are changed in the file too", "write"), ("Locked: change them in the file", "locked"))),
        script(dropdown("zenith.overview.look", "The overview shows (Alt+O)", "This space, every space above it",
                        ("This space, every space above it", "space"), ("Every space, a row each", "all"),
                        ("This space, a split's tiles together", "tiles"))),
        script(dropdown("zenith.overview.corner", "The overview's hot corner", "The top left",
                        ("The top left", "top-left"), ("The top right", "top-right"), ("The bottom left", "bottom-left"),
                        ("The bottom right", "bottom-right"), ("None", "off"))),
        script(dropdown("zenith.tabs.new-tab", "Where a new tab opens", "At the top (the left in a bar)",
                        ("At the top (the left in a bar)", "start"), ("At the bottom (the right in a bar)", "end"),
                        ("Just above the tab you're on (left of it in a bar)", "before"),
                        ("Just below the tab you're on (right of it in a bar)", "after"))),
        script(dropdown("zenith.shell.new-tile", "Where a new tile goes", "Along the tile's longer side",
                        ("Along the tile's longer side", "dwindle"), ("Always to the right", "right"), ("Always below", "below"))),
        script(dropdown("zenith.plus.glance-buttons", "Glance's and Peek's buttons", "To the right of the page",
                        ("To the right of the page", "right"), ("To the left of the page", "left"), ("Along its top, in a row", "top"), ("Along its bottom, in a row", "bottom"))),
        script(dropdown("zenith.shell.split-essential", "Splitting an essential", "Don't: say why",
                        ("Don't: say why", "warn"), ("Zen's way: a copy of the essential in the split", "copy"))),
        script(dropdown("zenith.shell.split-background", "Links opened in the background from a split", "A new tile",
                        ("A new tile", "tile"), ("A normal tab", "tab"))),
        script(dropdown("zenith.shell.tiles", "Tiles in one split", "4 (Zen's own)",
                        ("4 (Zen's own)", "4"), ("6", "6"), ("8", "8"), ("No limit (experimental)", "0"))),
        script(dropdown("zenith.plus.focus-scope", "Focus mode is on for", "The site you're on",
                        ("The site you're on", "site"), ("Every site", "all"))),
        script(dropdown("zenith.plus.focus-pages", "Focus mode and the page", "Articles in a reading view, the rest tidied",
                        ("Articles in a reading view, the rest tidied", "tidy"),
                        ("Articles in a reading view only", "reader"), ("Leave pages alone", "off"))),
        script(checkbox("zenith.plus.focus-video", "Video sites become a place to watch: no feed, recommendations, Shorts or autoplay", True)),
        when(script(checkbox("zenith.plus.focus-video-search", "Keep search (the home page is just a search box)", True)),
             "Video sites are left as they are", IF("zenith.plus.focus-video", True)),
        when(script(checkbox("zenith.plus.focus-video-description", "Keep the description and chapters", True)),
             "Video sites are left as they are", IF("zenith.plus.focus-video", True)),
        when(script(checkbox("zenith.plus.focus-video-playlist", "Keep the playlist you're in (under the video)", True)),
             "Video sites are left as they are", IF("zenith.plus.focus-video", True)),
        when(script(checkbox("zenith.plus.focus-video-comments", "Keep comments, folded behind a button", False)),
             "Video sites are left as they are", IF("zenith.plus.focus-video", True)),
        when(script(checkbox("zenith.plus.focus-video-subscriptions", "Keep subscriptions", False)),
             "Video sites are left as they are", IF("zenith.plus.focus-video", True)),
        when(script(sites("zenith.plus.focus-skip", "Sites focus mode leaves as they are", "Add a site (example.com)")),
             "Focus mode leaves every page alone", ANY(NOT("zenith.plus.focus-pages", "off"), IF("zenith.plus.focus-video", True))),
        script(checkbox("zenith.plus.focus-key", "Focus mode on Alt+Z: puts everything away but the page", True)),
        script(dropdown("zenith.plus.workspace-dots", "Workspace dots", "On switch",
                        ("Off", "off"), ("On switch", "switch"), ("Always", "always"))),
        script(checkbox("zenith.plus.workspace-flash", "Workspace flash: the top edge shows the new space's colour", True)),
        script(checkbox("zenith.plus.more-menu", "Rare right-click menu items in a More submenu", True)),
        script(checkbox("zenith.plus.key-switch-flash", "Extra: in compact mode, the sidebar shows briefly when you switch tabs by keyboard", False)),
        script(checkbox("zenith.plus.ready-pulse", "Extra: a pulse on the page's edge when a background tab has loaded", False)),
        script(checkbox("zenith.plus.minimap", "Sidebar minimap while the sidebar is hidden", True)),
        script(dropdown("zenith.plus.zoom-shows", "When you zoom", "A pill on the zoomed page",
                        ("A pill on the zoomed page", "pill"), ("Zen's note with the zoom", "toast"),
                        ("Both", "both"), ("Neither", "neither"))),
        script(checkbox("zenith.plus.pip-extras", "Picture-in-picture: the wheel resizes it, edges hold it, past a side edge it tucks away", True)),
        when(script(dropdown("zenith.plus.pip-within", "Picture-in-picture moves within", "The screen",
                             ("The screen", "screen"), ("The Zen window (it follows the window)", "zen"))),
             "Move and tuck is off", IF("zenith.plus.pip-extras", True)),
        script(checkbox("zenith.plus.media-art", "Cover art of what's playing behind the media card", True)),
        script(dropdown("zenith.plus.cookie-banners", "Cookie banners: answered for you", "Reject, or hide when there's no Reject",
                        ("Reject, or hide when there's no Reject", "reject-hide"), ("Reject only (leave the rest)", "reject"),
                        ("Hide them, answer nothing", "hide"), ("Leave them", "off"))),
        when(script(sites("zenith.plus.cookie-banners-skip", "Sites whose banners are left alone", "Add a site (example.com)")),
             "Cookie banners are left alone", NOT("zenith.plus.cookie-banners", "off")),
        script(dropdown("zenith.plus.cookie-policy", "Which cookies sites may set (Firefox's own setting)", "Firefox's own (Total Cookie Protection)",
                        ("Firefox's own (Total Cookie Protection)", "firefox"), ("No cross-site cookies", "cross"),
                        ("No cookies from trackers", "trackers"), ("Only sites you allow", "all"))),
        script(dropdown("zenith.plus.cookie-keep", "How long cookies are kept", "Until they expire",
                        ("Until they expire", "expire"), ("Until you close Zen (except sites you allow)", "session"))),
        script(checkbox("zenith.plus.cookie-notices", "Tell me when something new is blocked on a site, with Undo", True)),
        script(checkbox("zenith.plus.extension-copies", "Experimental: extension copies for other spaces (right-click an extension)", False)),
        script(dropdown("zenith.plus.download-delete", "Delete a download from its list (a bin beside Show in folder)", "One click",
                        ("One click", "one"), ("Two clicks (asks first)", "confirm"), ("No bin", "off"))),
        script(dropdown("zenith.motion.space-switch", "Switching spaces", "Quick (120 ms)",
                        ("Zen's slide (250 ms)", "zen"), ("Quick (120 ms)", "quick"), ("Instant", "instant"))),
        script(checkbox("zenith.plus.animate-zen", "Let Zen and Zenith animate even when the system asks for less motion", True)),
        script(checkbox("zenith.page.selection", "Text selection in web pages in the workspace colour", True)),
        script(checkbox("zenith.page.thin-scrollbars", "Thin scrollbars in web pages in the workspace colour", False)),
        script(checkbox("zenith.plus.sine-mods-first", "Sine's mods page: your mods first, marketplace folded away", True)),
        script(checkbox("zenith.plus.fast-start", "Fast start: the page you were on first, the rest of Zenith Plus right after", False)),
        script(checkbox("zenith.plus.local-ai", "Local AI: Firefox's own, on this computer (fetches its models once)", False)),
        when(script(dropdown("zenith.plus.ai-download-names", "Download names that say nothing (IMG_0931.jpg)", "Rename at once, with Undo",
                             ("Rename at once, with Undo", "rename"), ("Offer a clearer one", "suggest"), ("Leave them", "off"))),
             "Local AI is off", IF("zenith.plus.local-ai", True)),
        when(script(checkbox("zenith.plus.ai-topics", "Tabs by topic: the tab manager sorts loose tabs into named groups", True)),
             "Local AI is off", IF("zenith.plus.local-ai", True)),
    ],
}


def write_helper_rules(root):
    """Copy the dependencies into the settings helper, between its markers."""
    rules = {e["property"]: {"why": e["zenithWhy"], "conditions": e.get("conditions", []),
                             **({"platform": e["zenithPlatform"]} if "zenithPlatform" in e else {})}
             for prefs in MODS.values() for e in prefs if "conditions" in e or "zenithPlatform" in e}
    helper = root / "plus" / "scripts" / "zenith-settings.uc.mjs"
    text = helper.read_text(encoding="utf-8")
    start, end = "// --- rules: generated by tools/build_prefs.py ---", "// --- end of generated rules ---"
    a, b = text.index(start), text.index(end)
    body = "const RULES = " + json.dumps(rules, indent=2) + ";\n"
    helper.write_text(text[:a] + start + "\n" + body + text[b:], encoding="utf-8")


MOD_NAMES = {"core": "Zenith Core", "edges": "Zenith Edges", "tabs": "Zenith Tabs", "urlbar": "Zenith URL bar",
             "panels": "Zenith Panels", "motion": "Zenith Motion", "plus": "Zenith Plus"}
# Settings whose default is "leave it to Zen" (a choice that clears them).
ZEN_DEFAULTS = {"zenith.plus.material-windows", "zenith.plus.material-macos", "zenith.plus.material-linux",
                "zenith.plus.scroll"}
# "Follow preset" settings that no preset covers: what Zenith's CSS does
# when they're left blank.
FOLLOW_DEFAULTS = {"zenith.tabs.close-hover": "on"}


def page_schema():
    """The settings page's SCHEMA (see tools/settings_ui.py), checked
    against the settings: each appears once, with a description."""
    import settings_ui as ui
    entries = {e["property"]: (mod, e) for mod, prefs in MODS.items() for e in prefs if e["type"] != "separator"}
    # Buttons on the page that open something of Zen's (no setting behind them).
    entries.update({prop: ("action", {"property": prop, "type": "action", "label": a["label"]})
                    for prop, a in ui.ACTIONS.items()})
    placed = [p for s in ui.SECTIONS for g in s["groups"] for p in g[1]] + \
             [s["preset"] for s in ui.SECTIONS if s.get("preset")]
    problems = [f"not on the page: {p}" for p in entries if p not in placed]
    problems += [f"on the page twice: {p}" for p in set(placed) if placed.count(p) > 1]
    problems += [f"not a setting: {p}" for p in placed if p not in entries]
    problems += [f"no description: {p}" for p in entries
                 if p not in ui.DESCRIPTIONS and not p.endswith(".preset") and p not in ui.ACTIONS]
    for preset, info in ui.PRESETS.items():
        for prop, by_preset in info["sets"].items():
            if entries[prop][1].get("type") != "dropdown":
                continue  # (a text setting, as a bar's modules: any text)
            options = {o["value"] for o in entries[prop][1].get("options", [])}
            problems += [f"{preset} sets {prop} to unknown {v!r}" for v in by_preset.values() if v not in options]
    if problems:
        raise SystemExit("settings page:\n  " + "\n  ".join(problems))

    def setting(prop):
        mod, e = entries[prop]
        if mod == "action":
            a = ui.ACTIONS[prop]
            return {"property": prop, "label": a["label"], "type": "action", "extra": False, "desc": a["desc"],
                    "button": a["button"], "command": a["command"], "host": "Zen"}
        label = ui.LABELS.get(prop) or e["label"].removeprefix("Extra: ")
        out = {"property": prop, "label": label[:1].upper() + label[1:], "type": e["type"],
               "extra": e["label"].startswith("Extra: "), "desc": ui.DESCRIPTIONS.get(prop, ""),
               "host": MOD_NAMES[mod]}
        if prop in ui.WARNINGS:
            out["warn"] = ui.WARNINGS[prop]
        if e["type"] == "dropdown":
            # The page only exists with Plus, so "(needs Zenith Plus)" goes.
            options = [{**o, "label": o["label"].replace(" (needs Zenith Plus)", "")} for o in e["options"]]
            default = None
            placeholder = e.get("placeholder", "")
            if placeholder.startswith("Default (") and placeholder.endswith(")"):
                name = placeholder[len("Default ("):-1]
                match = next((o for o in options if o["label"] == name), None)
                if match:
                    default = match["value"]
                elif prop in ZEN_DEFAULTS:  # "Acrylic" = Zen's own choice: leaves the setting blank
                    options.insert(0, {"label": name, "value": ""})
                    default = ""
                else:
                    raise SystemExit(f"settings page: {prop}'s default {name!r} isn't one of its options")
            out["options"] = options
            out["default"] = FOLLOW_DEFAULTS.get(prop, default)
        elif e["type"] == "checkbox":
            out["default"] = e.get("defaultValue")  # None: a Zen setting, read its own default
        else:
            out["placeholder"] = e.get("placeholder", "")
            if "zenithList" in e:
                out["zenithList"] = e["zenithList"]
            if e.get("zenithKeys"):
                out["zenithKeys"] = True
            if e.get("zenithModules"):
                out["zenithModules"] = True
        if prop in ui.PARENTS:
            out["parent"] = ui.PARENTS[prop]
        if prop in ui.PICTURES:
            out["picture"] = True
        if "zenithRange" in e:
            out["range"] = e["zenithRange"]
        if "zenithWhy" in e:
            out["rule"] = {"why": e["zenithWhy"], "conditions": e.get("conditions", []),
                           **({"platform": e["zenithPlatform"]} if "zenithPlatform" in e else {})}
        return out

    sections = []
    for s in ui.SECTIONS:
        section = {k: s[k] for k in ("id", "title", "icon", "blurb")}
        if s.get("preset"):
            info = ui.PRESETS[s["preset"]]
            section["preset"] = {"property": s["preset"], "host": MOD_NAMES[entries[s["preset"]][0]],
                                 "default": info["default"], "sets": info["sets"],
                                 "values": [{"value": v, **d} for v, d in info["values"].items()]}
        section["groups"] = [{"title": g[0], "settings": [setting(p) for p in g[1]], **(g[2] if len(g) > 2 else {})} for g in s["groups"]]
        sections.append(section)
    return sections


def write_generated(path, start, end, body):
    text = path.read_text(encoding="utf-8")
    a, b = text.index(start), text.index(end)
    path.write_text(text[:a] + start + "\n" + body + text[b:], encoding="utf-8")


def main():
    root = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    write_helper_rules(root)
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    sections = page_schema()
    write_generated(root / "plus" / "scripts" / "zenith-settings-page.uc.mjs",
                    "// --- schema: generated by tools/build_prefs.py ---", "// --- end of generated schema ---",
                    "const SCHEMA = " + json.dumps(sections, indent=1, ensure_ascii=False) + ";\n")
    # Plus mirrors every dropdown onto the page's settings element, so a
    # change shows at once whichever loader (Zen or Sine) is in charge.
    dropdowns = {e["property"]: MOD_NAMES[mod] for mod, prefs in MODS.items() for e in prefs
                 if e["type"] == "dropdown" and not e.get("usedBy")}
    # (Into the part of Zenith Plus's script that holds them, then the script
    # is built from its parts: tools/build_plus.py.)
    plus_part = next(p for p in sorted((root / "plus" / "src" / "zenith-plus").glob("*.mjs"))
                     if "// --- dropdowns: generated by tools/build_prefs.py ---" in p.read_text(encoding="utf-8"))
    write_generated(plus_part,
                    "// --- dropdowns: generated by tools/build_prefs.py ---", "// --- end of generated dropdowns ---",
                    "const DROPDOWNS = " + json.dumps(dropdowns, indent=1) + ";\n")
    import build_plus
    build_plus.build(root)
    for name, prefs in MODS.items():
        out = root / name / "preferences.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(prefs, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"{out}: {len(prefs)} settings")
    # Every setting's label, description, choices and default, for the code
    # that reads and writes them (plus/pages/looks.mjs: the picker, the bars,
    # the settings page). A mod's own preferences.json isn't served to Plus's
    # pages, and defaults only exist here (a blank setting means its default).
    schema = {s["property"]: {k: s[k] for k in ("label", "type", "desc", "options", "default", "range") if k in s}
              for sec in sections for g in sec["groups"] for s in g["settings"] if s["type"] != "action"}
    presets = {sec["preset"]["property"]: {"default": sec["preset"]["default"], "sets": sec["preset"]["sets"],
                                          "values": [v["value"] for v in sec["preset"]["values"]]}
               for sec in sections if sec.get("preset")}
    (root / "plus" / "pages" / "schema.mjs").write_text(
        "// Generated by tools/build_prefs.py from tools/settings_ui.py and the mods' settings: don't edit.\n"
        "export const SCHEMA = " + json.dumps(schema, indent=1, ensure_ascii=False) + ";\n"
        "export const PRESETS = " + json.dumps(presets, indent=1, ensure_ascii=False) + ";\n", encoding="utf-8")
    (root / "plus" / "pages" / "look-options.json").unlink(missing_ok=True)


if __name__ == "__main__":
    main()
