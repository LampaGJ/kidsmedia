// @pocTriage: a committed UI-automation helper of tools/share-shortcut-icloud.sh (it drives the Shortcuts app, it transforms no data); stays in tools/.
// Drives the Shortcuts app on macOS through the Accessibility API (AXUIElement, via the JXA ObjC bridge) for tools/share-shortcut-icloud.sh.
// Every element is found by role and by its name in the AX tree (AXDescription, AXTitle or AXValue), waited for in a bounded loop, and checked before the next step.
// Every command prints one JSON object on stdout and exits 0 on success; on a miss it prints {"ok":false,"code":N,"error":"..."} and exits N.
// Exit codes: 3 Accessibility not granted, 4 the iCloud link item is missing or disabled, 5 an element was not found in time, 6 a selection check failed.
// Only the shortcut named by the caller is ever selected, and only when its row name equals that name exactly.
ObjC.import('ApplicationServices');
ObjC.import('Foundation');
ObjC.import('AppKit');
ObjC.import('stdlib');

var TIMEOUT_S = 12;

function fail(code, msg, extra) {
  var o = { ok: false, code: code, error: msg };
  if (extra) for (var k in extra) o[k] = extra[k];
  throw { shareFail: true, code: code, payload: o };
}

function out(text) { $.NSFileHandle.fileHandleWithStandardOutput.writeData($(text + '\n').dataUsingEncoding($.NSUTF8StringEncoding)); }
function sleep(sec) { $.NSThread.sleepForTimeInterval(sec); }

// ---- AX primitives -------------------------------------------------------------------------------------------
function copyAttr(el, name) {
  var ref = Ref();
  var err = $.AXUIElementCopyAttributeValue(el, $(name), ref);
  return err === 0 ? ref[0] : null;
}
function setAttr(el, name, value) { return $.AXUIElementSetAttributeValue(el, $(name), value); }
function str(el, name) {
  var v = copyAttr(el, name);
  if (v === null) return '';
  try { var o = ObjC.castRefToObject(v); var u = ObjC.unwrap(o.string || o); return (typeof u === 'object') ? '' : String(u); } catch (x) { return ''; }
}
function bool(el, name) { var v = copyAttr(el, name); if (v === null) return null; try { return !!ObjC.unwrap(ObjC.castRefToObject(v)); } catch (x) { return null; } }
function kids(el) {
  var c = copyAttr(el, 'AXChildren');
  if (c === null) return [];
  var a = ObjC.castRefToObject(c), n = ObjC.unwrap(a.count), out = [];
  for (var i = 0; i < n; i++) out.push(a.objectAtIndex(i));
  return out;
}
function name(el) { return str(el, 'AXDescription') || str(el, 'AXTitle') || str(el, 'AXValue'); }
function role(el) { return str(el, 'AXRole'); }
function press(el) { return $.AXUIElementPerformAction(el, $('AXPress')); }
function action(el, a) { return $.AXUIElementPerformAction(el, $(a)); }

// First element under `el` (depth-first, bounded depth) matching pred.
function find(el, pred, maxd) {
  if (pred(el)) return el;
  if (maxd <= 0) return null;
  var k = kids(el);
  for (var i = 0; i < k.length; i++) { var r = find(k[i], pred, maxd - 1); if (r) return r; }
  return null;
}
function findAll(el, pred, maxd, out) {
  out = out || [];
  if (pred(el)) out.push(el);
  if (maxd <= 0) return out;
  var k = kids(el);
  for (var i = 0; i < k.length; i++) findAll(k[i], pred, maxd - 1, out);
  return out;
}
var FRONT = null; // the Shortcuts app, once found: every wait loop keeps it in front, because another app taking focus disables the toolbar
function keepFront() {
  if (FRONT && $.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier !== FRONT.pid) Application('com.apple.shortcuts').activate();
}
function waitFor(label, fn, seconds) {
  var end = Date.now() + (seconds || TIMEOUT_S) * 1000;
  for (;;) {
    keepFront();
    var r = fn();
    if (r) return r;
    if (Date.now() > end) fail(5, 'timed out waiting for ' + label);
    sleep(0.25);
  }
}
function byRoleName(r, n) { return function (e) { return role(e) === r && (name(e) === n); }; }

// ---- the Shortcuts app ---------------------------------------------------------------------------------------
function appEl() {
  var apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.apple.shortcuts');
  if (apps.count === 0) fail(5, 'Shortcuts is not running');
  var pid = apps.objectAtIndex(0).processIdentifier;
  return { pid: pid, el: $.AXUIElementCreateApplication(pid) };
}
function windows(app) {
  var w = copyAttr(app.el, 'AXWindows');
  if (w === null) return [];
  var a = ObjC.castRefToObject(w), n = ObjC.unwrap(a.count), out = [];
  for (var i = 0; i < n; i++) out.push(a.objectAtIndex(i));
  return out;
}
// The library window is the one that holds the sidebar table (identifier library.sidebar).
function libraryWindow(app) {
  var ws = windows(app);
  for (var i = 0; i < ws.length; i++) {
    if (find(ws[i], function (e) { return str(e, 'AXIdentifier') === 'library.sidebar'; }, 4)) return ws[i];
  }
  return null;
}
// Keyboard and mouse events go to the front app, so Shortcuts is brought to the front and checked before any event is posted.
function ensureFront(app) {
  for (var i = 0; i < 24; i++) {
    if ($.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier === app.pid) return;
    if (i % 4 === 3) $.system('/usr/bin/open -b com.apple.shortcuts'); else Application('com.apple.shortcuts').activate();
    sleep(0.5);
  }
  fail(5, 'Shortcuts would not come to the front (another app keeps taking focus)');
}
function libWin(app) {
  FRONT = app;
  var reopened = false;
  var w = waitFor('the Shortcuts library window', function () {
    var lw = libraryWindow(app);
    if (!lw && !reopened) { reopened = true; $.system('/usr/bin/open -b com.apple.shortcuts'); } // the app can be running with every window closed
    return lw;
  });
  ensureFront(app);
  action(w, 'AXRaise');
  return w;
}

function toolbarOf(win) { return find(win, function (e) { return role(e) === 'AXToolbar'; }, 2); }
function toolbarButton(win, desc) {
  var tb = toolbarOf(win);
  return tb ? find(tb, byRoleName('AXButton', desc), 3) : null;
}
function searchField(win) {
  var tb = toolbarOf(win);
  return tb ? find(tb, function (e) { return role(e) === 'AXTextField'; }, 4) : null;
}
function viewRadio(win, desc) {
  return find(win, function (e) { return role(e) === 'AXRadioButton' && str(e, 'AXDescription') === desc; }, 6);
}
function viewMode(win) {
  var l = viewRadio(win, 'list view');
  return l && ObjC.unwrap(ObjC.castRefToObject(copyAttr(l, 'AXValue'))) == 1 ? 'list' : 'icon';
}
function listTable(win) { return find(win, function (e) { return str(e, 'AXIdentifier') === 'view.library.table'; }, 8); }
function setViewMode(win, mode) {
  var r = viewRadio(win, mode === 'list' ? 'list view' : 'icon view');
  if (!r) fail(5, 'the ' + mode + ' view control is missing');
  press(r);
  if (mode === 'list') waitFor('the list view table', function () { return listTable(win); });
}
// The search field's AX value can be set without the app re-running its query, so the text is typed: Edit > Search focuses the field, select all, type (or delete).
function setSearch(win, text) {
  var f = searchField(win);
  if (!f) fail(5, 'the search field is missing');
  var app = appEl();
  ensureFront(app);
  var mb = ObjC.castRefToObject(copyAttr(app.el, 'AXMenuBar'));
  var item = find(mb, function (e) { return role(e) === 'AXMenuItem' && str(e, 'AXTitle') === 'Search' && bool(e, 'AXEnabled') === true; }, 4);
  if (!item) fail(5, 'the Edit > Search menu item is missing');
  press(item);
  sleep(0.4);
  var se = Application('System Events');
  se.keystroke('a', { using: 'command down' });
  sleep(0.15);
  if (text === '') se.keyCode(51); else se.keystroke(text);
  sleep(0.4);
  var back = str(f, 'AXValue');
  if (back !== text) fail(6, 'the search field holds "' + back + '", not "' + text + '"');
}
// Rows of the list-view table as {el, name}; the name is the first static text of the row.
function rows(win) {
  var t = listTable(win);
  if (!t) return [];
  return kids(t).filter(function (e) { return role(e) === 'AXRow'; }).map(function (r, i) {
    var st = find(r, function (e) { return role(e) === 'AXStaticText'; }, 4);
    return { el: r, index: i, name: st ? str(st, 'AXValue') : '' };
  });
}
function rowSelected(r) { return bool(r.el, 'AXSelected') === true; }

// Filter the library by `n` and give the list up to 5 s to settle (every visible row name contains n); callers check the exact row names themselves.
function filterTo(win, n) {
  setSearch(win, '');   // clearing first makes the app drop its old query, so the new text is read as a fresh one
  sleep(0.6);
  setSearch(win, n);
  var low = n.toLowerCase(), start = Date.now(), end = start + 6000;
  while (Date.now() < end) {
    keepFront();
    var rs = rows(win);
    // an empty list counts as settled only after 3 s, because the results can render late
    if (rs.length > 0 ? rs.every(function (r) { return r.name.toLowerCase().indexOf(low) >= 0; }) : Date.now() - start > 3000) break;
    sleep(0.25);
  }
  sleep(0.5);
}

// Select the one row whose name is exactly `n`. Fails (6) when no row, or more than one row, has that exact name.
function selectExact(win, n) {
  filterTo(win, n);
  var rs = rows(win);
  var hits = rs.filter(function (r) { return r.name === n; });
  if (hits.length !== 1) fail(6, hits.length + ' rows are named exactly "' + n + '" (rows seen: ' + JSON.stringify(rs.map(function (r) { return r.name; })) + ')');
  // AXSelectedRows takes a subset of the table's own AXRows array; the target row is the one at hits[0].index.
  var tbl = listTable(win);
  var all = $.NSMutableArray.arrayWithArray(ObjC.castRefToObject(copyAttr(tbl, 'AXRows')));
  for (var i = ObjC.unwrap(all.count) - 1; i >= 0; i--) if (i !== hits[0].index) all.removeObjectAtIndex(i);
  var serr = setAttr(tbl, 'AXSelectedRows', all);
  if (serr !== 0) fail(6, 'could not select the row (AX error ' + serr + ')');
  setAttr(tbl, 'AXFocused', $.kCFBooleanTrue);
  waitFor('the row "' + n + '" to be selected', function () { return rowSelected(hits[0]); }, 4);
  var sel = rows(win).filter(rowSelected).map(function (r) { return r.name; });
  if (sel.length !== 1 || sel[0] !== n) fail(6, 'the selection is ' + JSON.stringify(sel) + ', not exactly "' + n + '"');
  return hits[0];
}

// Screen point of an element's centre (AXFrame), parsed from the AXValue description 'x:.. y:.. w:.. h:..'.
function centre(el) {
  var m = waitFor('an element frame', function () {
    var v = copyAttr(el, 'AXFrame');
    return v && /x:([\-0-9.]+) y:([\-0-9.]+) w:([\-0-9.]+) h:([\-0-9.]+)/.exec(ObjC.unwrap($.NSString.stringWithString(ObjC.castRefToObject(v).description)));
  }, 6);
  return { x: parseFloat(m[1]) + parseFloat(m[3]) / 2, y: parseFloat(m[2]) + parseFloat(m[4]) / 2 };
}
// Left-click at a point, then put the pointer back where it was.
function leftClick(pt) {
  ensureFront(appEl());
  var home = $.CGEventGetLocation($.CGEventCreate($()));
  var p = $.CGPointMake(pt.x, pt.y);
  $.CGWarpMouseCursorPosition(p);
  var down = $.CGEventCreateMouseEvent($(), $.kCGEventLeftMouseDown, p, $.kCGMouseButtonLeft);
  var up = $.CGEventCreateMouseEvent($(), $.kCGEventLeftMouseUp, p, $.kCGMouseButtonLeft);
  $.CGEventPost($.kCGHIDEventTap, down);
  sleep(0.05);
  $.CGEventPost($.kCGHIDEventTap, up);
  sleep(0.4);
  $.CGWarpMouseCursorPosition(home);
}
// Press and release the Escape key (closes a context menu or a popover).
function escapeKey() {
  ensureFront(appEl());
  var d = $.CGEventCreateKeyboardEvent($(), 53, true), u = $.CGEventCreateKeyboardEvent($(), 53, false);
  $.CGEventPost($.kCGHIDEventTap, d);
  sleep(0.05);
  $.CGEventPost($.kCGHIDEventTap, u);
  sleep(0.3);
}
// Right-click at a point, then put the pointer back where it was.
function rightClick(pt) {
  ensureFront(appEl());
  var home = $.CGEventGetLocation($.CGEventCreate($()));
  var p = $.CGPointMake(pt.x, pt.y);
  $.CGWarpMouseCursorPosition(p);
  var down = $.CGEventCreateMouseEvent($(), $.kCGEventRightMouseDown, p, $.kCGMouseButtonRight);
  var up = $.CGEventCreateMouseEvent($(), $.kCGEventRightMouseUp, p, $.kCGMouseButtonRight);
  $.CGEventPost($.kCGHIDEventTap, down);
  sleep(0.05);
  $.CGEventPost($.kCGHIDEventTap, up);
  sleep(0.4);
  $.CGWarpMouseCursorPosition(home);
}

// ---- menus ---------------------------------------------------------------------------------------------------
function menuItems(menu) { return findAll(menu, function (e) { return role(e) === 'AXMenuItem'; }, 3); }
// Context and popup menus are AXMenu elements under the app or its windows (the menu bar's own menus are excluded).
function openMenus(app) {
  var out = [];
  var roots = [app.el].concat(windows(app));
  roots.forEach(function (r) {
    findAll(r, function (e) {
      if (role(e) !== 'AXMenu') return false;
      var pr = copyAttr(e, 'AXParent');
      return !(pr && role(ObjC.castRefToObject(pr)) === 'AXMenuBarItem');
    }, 6, out);
  });
  return out;
}

function dump(el, d, maxd, cap, out) {
  var f = ['AXRole', 'AXSubrole', 'AXTitle', 'AXDescription', 'AXValue', 'AXHelp', 'AXIdentifier'];
  var bits = f.map(function (n) { var s = str(el, n); return s === '' ? '' : n.slice(2) + '=' + JSON.stringify(s.slice(0, 80)); }).filter(Boolean);
  ['AXEnabled', 'AXSelected'].forEach(function (n) { var b = bool(el, n); if (b !== null) bits.push(n.slice(2) + '=' + b); });
  out.push(Array(d + 1).join('  ') + bits.join(' '));
  if (d >= maxd) return out;
  var k = kids(el);
  for (var i = 0; i < Math.min(k.length, cap); i++) dump(k[i], d + 1, maxd, cap, out);
  if (k.length > cap) out.push(Array(d + 2).join('  ') + '... ' + (k.length - cap) + ' more');
  return out;
}

// The row context menu, if one is open: an AXMenu that is not a menu-bar menu or a submenu and offers Delete….
function contextMenu(app) {
  var found = [];
  [app.el].concat(windows(app)).forEach(function (root) {
    findAll(root, function (e) {
      if (role(e) !== 'AXMenu') return false;
      var pr = copyAttr(e, 'AXParent');
      var prole = pr ? role(ObjC.castRefToObject(pr)) : '';
      return prole !== 'AXMenuBarItem' && prole !== 'AXMenuItem' && prole !== 'AXMenuBar' && menuItems(e).some(function (i) { return str(i, 'AXTitle') === 'Delete…'; });
    }, 7, found);
  });
  return found.length ? found[0] : null;
}
// One Escape, then wait for the element to leave the AX tree before any second Escape: an extra Escape with nothing open can close the library window.
function escapeUntilGone(isOpen, what) {
  for (var i = 0; i < 3 && isOpen(); i++) {
    escapeKey();
    var end = Date.now() + 2500;
    while (Date.now() < end && isOpen()) sleep(0.25);
  }
  if (isOpen()) fail(5, what + ' would not close');
}
function closeContextMenu(app) { escapeUntilGone(function () { return !!contextMenu(app); }, 'the row context menu'); }
// Right-click the (selected) row and return the context menu; one retry, because a first click can land while the window is still settling.
function openContextMenu(app, win, row) {
  closeContextMenu(app);
  for (var attempt = 0; attempt < 2; attempt++) {
    rightClick(centre(row.el));
    var end = Date.now() + 3000, m = null;
    while (Date.now() < end && !(m = contextMenu(app))) sleep(0.25);
    if (m) return m;
  }
  fail(5, 'timed out waiting for the row context menu');
}
// The confirmation dialog of a delete: a sheet on the library window or a window of its own, holding an AXButton titled Delete.
function dialogRoots(app, win) {
  var roots = [];
  var sheets = findAll(win, function (e) { return role(e) === 'AXSheet'; }, 3);
  sheets.forEach(function (x) { roots.push(x); });
  windows(app).forEach(function (w) { if (!libraryWindow2(w)) roots.push(w); });
  return roots;
}
function libraryWindow2(w) { return !!find(w, function (e) { return str(e, 'AXIdentifier') === 'library.sidebar'; }, 4); }
function confirmButton(app, win) {
  var rs = dialogRoots(app, win);
  for (var i = 0; i < rs.length; i++) {
    var b = find(rs[i], function (e) { return role(e) === 'AXButton' && (str(e, 'AXTitle') === 'Delete' || str(e, 'AXDescription') === 'Delete'); }, 6);
    if (b) return b;
  }
  return null;
}
function dialogText(app, win) {
  var out = [];
  dialogRoots(app, win).forEach(function (r) { findAll(r, function (e) { return role(e) === 'AXStaticText'; }, 6).forEach(function (t) { out.push(str(t, 'AXValue')); }); });
  return out;
}

// ---- sidebar: the library must list "All Shortcuts", or a freshly imported shortcut would not be in view ----
function sidebarRows(win) {
  var t = find(win, function (e) { return str(e, 'AXIdentifier') === 'library.sidebar'; }, 4);
  if (!t) return [];
  return kids(t).filter(function (e) { return role(e) === 'AXRow'; }).map(function (r, i) {
    var tx = find(r, function (e) { var ro = role(e); return (ro === 'AXStaticText' || ro === 'AXTextField') && str(e, 'AXValue') !== '' && !/^[0-9]+$/.test(str(e, 'AXValue')); }, 4);
    return { el: r, index: i, name: tx ? str(tx, 'AXValue') : '', selected: bool(r, 'AXSelected') === true };
  });
}
function selectSidebar(win, n) {
  var rs = sidebarRows(win), hit = rs.filter(function (r) { return r.name === n; });
  if (hit.length !== 1) fail(5, hit.length + ' sidebar rows are named "' + n + '"');
  var t = find(win, function (e) { return str(e, 'AXIdentifier') === 'library.sidebar'; }, 4);
  var all = $.NSMutableArray.arrayWithArray(ObjC.castRefToObject(copyAttr(t, 'AXRows')));
  for (var i = ObjC.unwrap(all.count) - 1; i >= 0; i--) if (i !== hit[0].index) all.removeObjectAtIndex(i);
  if (setAttr(t, 'AXSelectedRows', all) !== 0) fail(6, 'could not select the sidebar row "' + n + '"');
  waitFor('the sidebar row "' + n + '" to be selected', function () { return sidebarRows(win).some(function (r) { return r.name === n && r.selected; }); }, 5);
}
function popover(win) { return find(toolbarOf(win), function (e) { return role(e) === 'AXPopover'; }, 4); }
// Select the exactly-named row, open the toolbar Share popover and return {pop, copyLink}; fails with 4 when Copy iCloud Link is missing or disabled.
function openSharePopover(win, n) {
  selectExact(win, n);
  var share = toolbarButton(win, 'Share');
  if (!share) fail(5, 'the toolbar Share button is missing');
  waitFor('the Share button to be enabled', function () { return bool(share, 'AXEnabled') === true; }, 5);
  press(share);
  var pop = waitFor('the Share popover', function () { return popover(win); }, 6);
  var link = find(pop, byRoleName('AXButton', 'Copy iCloud Link'), 6);
  if (!link || bool(link, 'AXEnabled') !== true) {
    var names = findAll(pop, function (e) { return role(e) === 'AXButton'; }, 6).map(function (b) { return name(b); });
    escapeKey();
    fail(4, 'the Share popover has no enabled "Copy iCloud Link" item (is iCloud sign-in or Shortcuts sync off?)', { buttons: names.length });
  }
  return { pop: pop, link: link };
}
// Copy iCloud Link raises a sheet on the library window ("Create iCloud Link", buttons Cancel and Share); its Share button uploads the shortcut and puts the link on the clipboard.
function createLinkSheet(win) {
  var sh = find(win, function (e) { return role(e) === 'AXSheet'; }, 3);
  return sh && find(sh, function (e) { return role(e) === 'AXStaticText' && str(e, 'AXValue') === 'Create iCloud Link'; }, 3) ? sh : null;
}
function confirmCreateLink(win) {
  var sheet = waitFor('the Create iCloud Link sheet', function () { return createLinkSheet(win); }, 20);
  var btn = find(sheet, function (e) { return role(e) === 'AXButton' && str(e, 'AXTitle') === 'Share'; }, 3);
  if (!btn) fail(5, 'the Create iCloud Link sheet has no Share button');
  var err = press(btn);
  if (err !== 0) fail(5, 'pressing Share in the Create iCloud Link sheet failed (AX error ' + err + ')');
  waitFor('the Create iCloud Link sheet to close', function () { return !createLinkSheet(win); }, 30);
}
function closePopover(win) { escapeUntilGone(function () { return !!popover(win); }, 'the Share popover'); }

// ---- probes: what is on screen and on the pasteboard while a link is being made (read-only except the one named button) ----
function pasteboardState() {
  var pb = $.NSPasteboard.generalPasteboard, t = pb.types, types = [];
  for (var i = 0; i < t.count; i++) {
    var ty = t.objectAtIndex(i), js = null;
    try { var v = pb.stringForType(ty); var u = v ? ObjC.unwrap(v) : null; js = typeof u === 'string' ? (/^https:\/\/www\.icloud\.com\/|^probe-sentinel/.test(u) ? u.slice(0, 120) : '<redacted ' + u.length + ' chars>') : null; } catch (x) {}
    types.push({ type: ObjC.unwrap(ty), string: js });
  }
  return { changeCount: Number(pb.changeCount), types: types };
}
// Windows of a process found by bundle id: title, sheets, popovers, and the names of action buttons. Other shortcuts' names and the people in the share sheet are counted, never listed.
var ACTION_BUTTON = /^(Copy|Copy Link|Share|Cancel|Allow|Don’t Allow|Done|Delete|Replace|Keep Both|OK|Stop Sharing|Add Shortcut|AirDrop|Mail|Messages|Notes|Reminders|Freeform|Journal|Add to Reading List|Open in News|Shortcuts|Edit Extensions…)$|iCloud|Link/;
function surfaces(bundle) {
  var apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundle);
  if (apps.count === 0) return null;
  var el = $.AXUIElementCreateApplication(apps.objectAtIndex(0).processIdentifier);
  var wr = copyAttr(el, 'AXWindows');
  var wins = wr ? ObjC.castRefToObject(wr) : null, out = [];
  for (var i = 0; wins && i < wins.count; i++) {
    var w = wins.objectAtIndex(i), lib = !!find(w, function (e) { return str(e, 'AXIdentifier') === 'library.sidebar'; }, 4);
    var sheets = findAll(w, function (e) { return role(e) === 'AXSheet'; }, 4), pops = findAll(w, function (e) { return role(e) === 'AXPopover'; }, 6);
    var roots = lib ? sheets.concat(pops) : [w];
    var btns = [];
    roots.forEach(function (r) { findAll(r, function (e) { return role(e) === 'AXButton' && name(e) !== ''; }, 9).forEach(function (b) { btns.push(name(b)); }); });
    var shown = btns.filter(function (n, i2) { return btns.indexOf(n) === i2 && ACTION_BUTTON.test(n); });
    var texts = [];
    roots.forEach(function (r) { findAll(r, function (e) { return role(e) === 'AXStaticText' && str(e, 'AXValue') !== ''; }, 9).forEach(function (t) { texts.push(str(t, 'AXValue').slice(0, 90)); }); });
    if (lib) texts = texts.filter(function (t) { return /iCloud|link|Link|shortcut/.test(t); });
    out.push({ title: str(w, 'AXTitle'), library: lib, sheets: sheets.length, popovers: pops.length, buttons: shown, otherButtons: btns.length - shown.length, texts: texts.slice(0, 6) });
  }
  return out;
}
var WATCHED = ['com.apple.shortcuts', 'com.apple.WorkflowKit.ShortcutsViewService', 'com.apple.sharing.ShareSheetUI', 'com.apple.UserNotificationCenter'];
function snapshot() {
  var o = {};
  WATCHED.forEach(function (b) { var s = surfaces(b); if (s && s.length) o[b] = s; });
  return o;
}
// A second dialog may offer a button named exactly "Copy Link"; returns the button, or null.
function findCopyLink() {
  for (var i = 0; i < WATCHED.length; i++) {
    var apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(WATCHED[i]);
    if (apps.count === 0) continue;
    var el = $.AXUIElementCreateApplication(apps.objectAtIndex(0).processIdentifier);
    var wr = copyAttr(el, 'AXWindows');
    var wins = wr ? ObjC.castRefToObject(wr) : null;
    for (var j = 0; wins && j < wins.count; j++) {
      var b = find(wins.objectAtIndex(j), function (e) { return role(e) === 'AXButton' && name(e) === 'Copy Link'; }, 9);
      if (b) return b;
    }
  }
  return null;
}

// ---- commands ------------------------------------------------------------------------------------------------
var commands = {
  // Reads a real UI element of Shortcuts (the toolbar New Shortcut button), not just the process name.
  preflight: function () {
    if (!$.AXIsProcessTrusted()) fail(3, 'this process is not trusted for Accessibility');
    var app = appEl();
    var win = libWin(app);
    if (!toolbarButton(win, 'New Shortcut')) fail(3, 'Accessibility is on but the Shortcuts toolbar cannot be read');
    var f = searchField(win);
    return { pid: app.pid, window: str(win, 'AXTitle'), viewMode: viewMode(win), search: f ? str(f, 'AXValue') : '' };
  },
  // dump <window index> <depth> <cap>
  dump: function (a) {
    var app = appEl(), ws = windows(app), out = [];
    out.push('windows: ' + ws.length);
    dump(ws[parseInt(a[0] || '0', 10)], 0, parseInt(a[1] || '5', 10), parseInt(a[2] || '10', 10), out);
    return { tree: out.join('\n') };
  },
  // Filter to a name in list view and report the rows (nothing is selected).
  rows: function (a) {
    var app = appEl(), win = libWin(app);
    if (viewMode(win) !== 'list') setViewMode(win, 'list');
    filterTo(win, a[0]);
    return { rows: rows(win).map(function (r) { return r.name; }) };
  },
  select: function (a) {
    var app = appEl(), win = libWin(app);
    if (viewMode(win) !== 'list') setViewMode(win, 'list');
    return { selected: selectExact(win, a[0]).name };
  },
  // Select the exactly-named row, open its context menu and list the items (nothing is pressed).
  menu: function (a) {
    var app = appEl(), win = libWin(app);
    if (viewMode(win) !== 'list') setViewMode(win, 'list');
    var r = selectExact(win, a[0]);
    var e = action(r.el, 'AXShowMenu');
    sleep(0.8);
    var ms = openMenus(app), items = [];
    ms.forEach(function (m) { menuItems(m).forEach(function (i) { items.push({ title: str(i, 'AXTitle'), enabled: bool(i, 'AXEnabled'), kids: kids(i).length }); }); });
    return { showMenuErr: e, menus: ms.length, items: items };
  },
  // menubar <top menu title>: list the items (and one submenu level) of a menu-bar menu without opening it.
  menubar: function (a) {
    var app = appEl();
    var mb = copyAttr(app.el, 'AXMenuBar');
    var top = find(ObjC.castRefToObject(mb), byRoleName('AXMenuBarItem', a[0]), 2);
    if (!top) fail(5, 'no menu bar item ' + a[0]);
    var menu = find(top, function (e) { return role(e) === 'AXMenu'; }, 1);
    var items = kids(menu).map(function (i) {
      var sub = find(i, function (e) { return role(e) === 'AXMenu'; }, 1);
      return { title: str(i, 'AXTitle'), enabled: bool(i, 'AXEnabled'), sub: sub ? kids(sub).map(function (j) { return { title: str(j, 'AXTitle'), enabled: bool(j, 'AXEnabled') }; }) : null };
    });
    return { menu: a[0], items: items };
  },
  // where <text>: every element of the app (windows, menu bar excluded) whose name contains text, with its ancestor roles.
  where: function (a) {
    var app = appEl(), low = a[0].toLowerCase(), hits = [];
    var roots = [{ label: 'app', el: app.el }];
    roots.forEach(function (r) {
      findAll(r.el, function (e) { var n = name(e) || str(e, 'AXTitle'); return n !== '' && n.toLowerCase().indexOf(low) >= 0 && role(e) !== 'AXMenuBarItem'; }, 9).forEach(function (e) {
        var chain = [], p = e, guard = 0;
        while (p && guard++ < 8) { chain.push(role(p) + (str(p, 'AXTitle') ? ':' + str(p, 'AXTitle') : '')); var pr = copyAttr(p, 'AXParent'); p = pr ? ObjC.castRefToObject(pr) : null; }
        hits.push({ role: role(e), name: name(e), enabled: bool(e, 'AXEnabled'), chain: chain.join(' < ') });
      });
    });
    return { hits: hits };
  },
  // popover: dump the open popover under the toolbar Share button (read-only).
  popover: function () {
    var app = appEl(), win = libWin(app), out = [];
    var pop = find(toolbarOf(win), function (e) { return role(e) === 'AXPopover'; }, 4);
    if (!pop) fail(5, 'no popover is open');
    dump(pop, 0, 6, 20, out);
    return { tree: out.join('\n') };
  },
  // actions <name>: action names and custom actions of the exactly-named row and its descendants (read-only).
  actions: function (a) {
    var app = appEl(), win = libWin(app);
    if (viewMode(win) !== 'list') setViewMode(win, 'list');
    var r = selectExact(win, a[0]);
    var out = [];
    findAll(r.el, function () { return true; }, 5).forEach(function (e) {
      var ref = Ref();
      $.AXUIElementCopyActionNames(e, ref);
      var names = ref[0] ? ObjC.deepUnwrap(ObjC.castRefToObject(ref[0])) : [];
      var ca = copyAttr(e, 'AXCustomActions');
      out.push(role(e) + ' ' + JSON.stringify(name(e)) + ' actions=' + JSON.stringify(names) + (ca ? ' custom=' + JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject(ca)).map ? String(ObjC.castRefToObject(ca).description) : '') : ''));
    });
    return { elements: out };
  },
  // ctx <name>: select the exactly-named row, right-click it and list the context menu (read-only: the menu is cancelled).
  ctx: function (a) {
    var app = appEl(), win = libWin(app);
    if (viewMode(win) !== 'list') setViewMode(win, 'list');
    var m = openContextMenu(app, win, selectExact(win, a[0]));
    var items = menuItems(m).map(function (i) { return { title: str(i, 'AXTitle'), enabled: bool(i, 'AXEnabled') }; });
    closeContextMenu(app);
    return { items: items };
  },
  // delete <name>: the row named exactly <name>, context menu Delete…, confirm in the dialog, wait until no row has that name.
  delete: function (a) {
    var app = appEl(), win = libWin(app), n = a[0];
    if (viewMode(win) !== 'list') setViewMode(win, 'list');
    var m = openContextMenu(app, win, selectExact(win, n));
    var item = find(m, function (e) { return role(e) === 'AXMenuItem' && str(e, 'AXTitle') === 'Delete…'; }, 1);
    if (!item || bool(item, 'AXEnabled') !== true) fail(5, 'the context menu has no enabled Delete… item');
    press(item);
    var btn = waitFor('the Delete confirmation button', function () { return confirmButton(app, win); });
    var dialog = dialogText(app, win);
    if (dialog.join(' ').indexOf(n) < 0 && dialog.length > 0) fail(6, 'the confirmation dialog does not name "' + n + '": ' + JSON.stringify(dialog));
    press(btn);
    waitFor('the row "' + n + '" to disappear', function () { filterTo(win, n); return rows(win).every(function (r) { return r.name !== n; }); });
    return { deleted: n, dialog: dialog };
  },
  // prepare: list view on "All Shortcuts"; returns what to restore.
  prepare: function () {
    var app = appEl(), win = libWin(app);
    var f = searchField(win);
    var prev = { viewMode: viewMode(win), search: f ? str(f, 'AXValue') : '', sidebar: (sidebarRows(win).filter(function (r) { return r.selected; })[0] || {}).name || '' };
    if (prev.sidebar !== 'All Shortcuts') selectSidebar(win, 'All Shortcuts');
    if (prev.viewMode !== 'list') setViewMode(win, 'list');
    return prev;
  },
  // share <name> discover|copy: open the Share popover for the exactly-named row; discover only checks Copy iCloud Link and closes the popover, copy presses it.
  share: function (a) {
    var app = appEl(), win = libWin(app);
    if (viewMode(win) !== 'list') setViewMode(win, 'list');
    var o = openSharePopover(win, a[0]);
    if (a[1] === 'discover') { closePopover(win); return { copyICloudLink: 'present and enabled', popoverClosed: !popover(win) }; }
    var err = press(o.link);
    if (err !== 0) fail(5, 'pressing Copy iCloud Link failed (AX error ' + err + ')');
    confirmCreateLink(win);
    // the popover closes once the link is on the clipboard; wait up to 45 s, then close it ourselves
    var end = Date.now() + 45000;
    while (Date.now() < end && popover(win)) sleep(0.4);
    var stillOpen = !!popover(win);
    if (stillOpen) closePopover(win);
    return { pressed: true, popoverClosedItself: !stillOpen };
  },
  // add-shortcut <name>: the import window titled by a heading <name>: press Add Shortcut and wait until that window is gone.
  'add-shortcut': function (a) {
    var app = appEl();
    var w = waitFor('the import window with an Add Shortcut button', function () {
      var ws = windows(app);
      for (var i = 0; i < ws.length; i++) if (!libraryWindow2(ws[i]) && find(ws[i], byRoleName('AXButton', 'Add Shortcut'), 8)) return ws[i];
      return null;
    }, 25);
    var h = find(w, function (e) { return role(e) === 'AXHeading' && name(e) === a[0]; }, 8);
    if (!h) fail(6, 'the import window does not carry the heading "' + a[0] + '"');
    var err = press(find(w, byRoleName('AXButton', 'Add Shortcut'), 8));
    if (err !== 0) fail(5, 'pressing Add Shortcut failed (AX error ' + err + ')');
    waitFor('the import window to close', function () { return windows(app).every(function (x) { return libraryWindow2(x) || !find(x, byRoleName('AXButton', 'Add Shortcut'), 8); }); }, 15);
    return { added: a[0] };
  },
  // dump-process <bundle id>: roles, titles and descriptions of every element of the process's windows (read-only exploration helper).
  'dump-process': function (a) {
    var apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(a[0]);
    if (apps.count === 0) fail(5, 'no process ' + a[0]);
    var el = $.AXUIElementCreateApplication(apps.objectAtIndex(0).processIdentifier), wr = copyAttr(el, 'AXWindows'), lines = [];
    var wins = wr ? ObjC.castRefToObject(wr) : null;
    for (var i = 0; wins && i < wins.count; i++) dump(wins.objectAtIndex(i), 0, 9, 120, lines);
    return { tree: lines.join('\n') };
  },
  // close-import <name>: close every import window whose heading is exactly <name> (a window left behind by a refused import); never presses Add Shortcut.
  'close-import': function (a) {
    var app = appEl(), closed = 0;
    windows(app).forEach(function (w) {
      if (libraryWindow2(w) || !find(w, byRoleName('AXButton', 'Add Shortcut'), 8)) return;
      if (!find(w, function (e) { return role(e) === 'AXHeading' && name(e) === a[0]; }, 8)) return;
      var sheet = find(w, function (e) { return role(e) === 'AXSheet'; }, 4);
      var dismiss = sheet && (find(sheet, byRoleName('AXButton', 'OK'), 4) || find(sheet, byRoleName('AXButton', 'Cancel'), 4));
      if (dismiss) { press(dismiss); sleep(0.4); }
      var cb = copyAttr(w, 'AXCloseButton');
      if (cb && press(ObjC.castRefToObject(cb)) === 0) closed++;
    });
    return { closed: closed };
  },
  // watch <seconds, at most 120> <stop file> <helper name> [trace file] [op] [mode press|observe|always]: the bounded answerer of the two surfaces a CLI-run helper raises.
  // Presses Allow Once (Always Allow once per kind of alert in mode always, never on a delete run; nothing in mode observe; Delete, never Delete Always, while op is delete) on a Privacy alert whose text names the helper in curly quotes, and Share on a "Create iCloud Link" sheet;
  // every press is by role and exact title, never blind. Ends when the stop file exists or the time is up, never later than 120 s, and then presses Don’t Allow on
  // any enabled alert of the helper that is still open, so a run that was cut off leaves no alert behind. The optional trace file gets one line each time the surfaces change.
  watch: function (a) {
    var secs = Math.min(parseInt(a[0], 10) || 120, 120), stopFile = a[1], helper = a[2] || 'KidsMediaLib', trace = a[3] || '', op = a[4] || '', mode = a[5] || 'press';
    var started = Date.now(), end = started + secs * 1000, pressed = [], last = '', reason = 'time', alertsSeen = {}, alwaysDone = {};
    var fm = $.NSFileManager.defaultManager;
    function t() { return Math.round((Date.now() - started) / 100) / 10; }
    var traceLines = [];
    function logLine(o) {
      if (!trace) return;
      traceLines.push(JSON.stringify(o));
      $(traceLines.join('\n') + '\n').writeToFileAtomicallyEncodingError(trace, true, $.NSUTF8StringEncoding, null);
    }
    // every process that can host the alert: its sheets, and its windows other than the library window (whose 400+ rows are never walked); deny: press Don’t Allow instead of answering
    var seen = [];
    function scan(bundle, deny) {
      var apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundle);
      if (apps.count === 0) return;
      var el = $.AXUIElementCreateApplication(apps.objectAtIndex(0).processIdentifier), wr = copyAttr(el, 'AXWindows');
      if (!wr) return;
      var wins = ObjC.castRefToObject(wr), roots = [];
      for (var i = 0; i < wins.count; i++) {
        var w = wins.objectAtIndex(i);
        // an alert is a small window titled Privacy; the editor and library windows of the Shortcuts app are huge trees and are never walked
        if (bundle !== 'com.apple.shortcuts' || str(w, 'AXTitle') === 'Privacy') roots.push(w);
        findAll(w, function (e) { return role(e) === 'AXSheet'; }, 3).forEach(function (c) { roots.push(c); }); // the Create iCloud Link sheet sits within three levels of its window
      }
      roots.forEach(function (r) {
        var texts = findAll(r, function (e) { return role(e) === 'AXStaticText'; }, 8).map(function (x) { return str(x, 'AXValue'); });
        var joined = texts.join(' | ');
        var buttons = findAll(r, function (e) { return role(e) === 'AXButton'; }, 8);
        function label(b) { return str(b, 'AXTitle') || str(b, 'AXDescription'); }
        function btn(title) { for (var j = 0; j < buttons.length; j++) if (label(buttons[j]) === title && bool(buttons[j], 'AXEnabled') !== false) return buttons[j]; return null; }
        if (!deny) seen.push({ b: bundle.split('.').pop(), role: role(r), text: (texts[0] || '').slice(0, 70), buttons: buttons.map(label).filter(Boolean).slice(0, 6) });
        var allow = btn('Allow') || btn('Allow Once'), dont = btn('Don’t Allow') || btn('Cancel');
        // the delete alert (buttons Cancel, Delete, Delete Always) is answered only while a delete is running, and never with Delete Always
        if (!allow && op === 'delete' && texts.length && /^Allow “[^”]+” to delete 1 shortcut\?$/.test(texts[0])) allow = btn('Delete');
        if (dont && joined.indexOf('“' + helper + '”') >= 0) {
          // every alert of the helper is recorded when first and last seen, whether or not anything is pressed
          var key = (texts[0] || '').slice(0, 100), rec = alertsSeen[key] || (alertsSeen[key] = { firstT: t(), count: 0, buttons: buttons.map(label).filter(Boolean).slice(0, 6) });
          rec.lastT = t(); rec.count++;
          if (deny) pressed.push({ t: t(), surface: 'Privacy alert (denied at the end)', bundle: bundle, text: key, err: press(dont) });
          else if (mode === 'observe') { /* observe only: nothing is pressed */ }
          else {
            // mode always: Always Allow once per kind of alert (the numbers in the text do not make a new kind), Allow Once for a repeat
            var kind = key.replace(/[0-9]+/g, 'N'), always = (mode === 'always' && op !== 'delete' && !alwaysDone[kind]) ? btn('Always Allow') : null;
            if (mode === 'always' && !always && !alwaysDone[kind] && op !== 'delete' && !rec.noAlways) rec.noAlways = !btn('Always Allow');
            var target = always || allow;
            if (target) { if (always) alwaysDone[kind] = true; pressed.push({ t: t(), surface: 'Privacy alert', bundle: bundle, button: label(target), text: key, err: press(target) }); }
          }
          return;
        }
        var share = btn('Share'), cancel = btn('Cancel');
        if (!deny && share && cancel && texts.indexOf('Create iCloud Link') >= 0) {
          pressed.push({ t: t(), surface: 'Create iCloud Link sheet', bundle: bundle, err: press(share) });
        }
      });
    }
    while (Date.now() < end) {
      if (stopFile && fm.fileExistsAtPath($(stopFile))) { reason = 'stop file'; break; }
      seen = [];
      WATCHED.forEach(function (b) { scan(b, false); });
      var snap = JSON.stringify(seen);
      if (snap !== last) { logLine({ t: t(), surfaces: seen, pressedSoFar: pressed.length }); last = snap; }
      sleep(0.3);
    }
    sleep(0.5);
    for (var k = 0; k < 2; k++) { WATCHED.forEach(function (b) { scan(b, true); }); sleep(0.4); }
    return { mode: mode, pressed: pressed, alertsSeen: alertsSeen, ended: reason, seconds: t() };
  },
  // restore <view mode> <search text> <sidebar row>
  restore: function (a) {
    var app = appEl(), win = libWin(app);
    setSearch(win, a[1] || '');
    if (a[2]) selectSidebar(win, a[2]);
    if (a[0]) setViewMode(win, a[0]);
    return { viewMode: viewMode(win) };
  },
  // click <name>: left-click the exactly-named row (exploration helper).
  click: function (a) {
    var app = appEl(), win = libWin(app);
    leftClick(centre(selectExact(win, a[0]).el));
    return { clicked: a[0] };
  },
  // confirm-share: answer a Create iCloud Link sheet that is already open (recovery helper).
  'confirm-share': function () { var app = appEl(), win = libWin(app); confirmCreateLink(win); return { confirmed: true }; },
  // visible: the rows currently listed and the search text, without changing anything.
  visible: function () {
    var app = appEl(), win = libWin(app), f = searchField(win);
    return { search: f ? str(f, 'AXValue') : '', rows: rows(win).map(function (r) { return r.name; }) };
  },
  // probe-share <name> <seconds>: Share > Copy iCloud Link > Share in the sheet, then log every second what is on screen and on the pasteboard; presses a button named exactly "Copy Link" if one appears.
  'probe-share': function (a) {
    var app = appEl(), win = libWin(app), n = a[0], secs = parseInt(a[1] || '30', 10), log = [];
    if (viewMode(win) !== 'list') setViewMode(win, 'list');
    var o = openSharePopover(win, n);
    log.push({ t: -1, step: 'popover open, before pressing Copy iCloud Link', pasteboard: pasteboardState(), surfaces: snapshot() });
    press(o.link);
    var sheet = waitFor('the Create iCloud Link sheet', function () { return createLinkSheet(win); }, 20);
    log.push({ t: -0.5, step: 'sheet shown, before pressing Share', pasteboard: pasteboardState(), surfaces: snapshot() });
    var btn = find(sheet, function (e) { return role(e) === 'AXButton' && str(e, 'AXTitle') === 'Share'; }, 3);
    if (!btn) fail(5, 'no Share button in the sheet');
    press(btn);
    var pressedCopyLink = null;
    for (var t = 0; t <= secs; t++) {
      var entry = { t: t, pasteboard: pasteboardState(), surfaces: snapshot() };
      var cl = pressedCopyLink ? null : findCopyLink();
      if (cl) { entry.pressedCopyLink = press(cl); pressedCopyLink = t; }
      log.push(entry);
      sleep(1);
    }
    return { log: log, pressedCopyLinkAt: pressedCopyLink };
  },
  // pasteboard: the pasteboard's change count and every type with its string value.
  pasteboard: function () { return pasteboardState(); },
  // surfaces: every Shortcuts-related window now, with buttons and texts.
  surfaces: function () { return snapshot(); },
  escape: function () { var app = appEl(); libWin(app); escapeKey(); return { sent: true }; },
  toolbar: function () {
    var app = appEl(), win = libWin(app);
    return { buttons: kids(toolbarOf(win)).map(function (e) { return { role: role(e), desc: str(e, 'AXDescription'), help: str(e, 'AXHelp'), enabled: bool(e, 'AXEnabled') }; }) };
  },
  // press <window index> <role> <name>: press the first matching element of a window (exploration helper)
  press: function (a) {
    var app = appEl(), ws = windows(app);
    var el = find(ws[parseInt(a[0], 10)], byRoleName(a[1], a[2]), 10);
    if (!el) fail(5, 'no ' + a[1] + ' named ' + a[2]);
    return { err: press(el) };
  }
};

function run(argv) {
  var cmd = argv[0];
  try {
    if (!commands[cmd]) fail(2, 'unknown command ' + cmd);
    var res = commands[cmd](argv.slice(1));
    res.ok = true;
    out(JSON.stringify(res));
  } catch (e) {
    if (e && e.shareFail) { out(JSON.stringify(e.payload)); $.exit(e.code); }
    out(JSON.stringify({ ok: false, code: 1, error: String((e && e.message) || e) }));
    $.exit(1);
  }
}
