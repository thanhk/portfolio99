// IG Follow Checker v1.3.0 – Last updated 2026-12-23
// This bookmarklet runs entirely in your browser and makes requests only to Instagram's own APIs.
// No data is sent to external servers. You can verify this by checking the Network tab in DevTools.
export const igFollowCheckerSource = String.raw`
javascript:(async function () {
  // === CONFIGURATION ===
  const VERSION = "1.3.0";
  const HOME = "https://www.instagram.com";
  const UPDATE_URL = "https://thanhk.com/projects";
  const IG_APP_ID = "936619743392459"; // Public app ID that Instagram's own website sends
  const PAGE_SIZE = 200; // Users to request per page (Instagram may return fewer)
  const SMALL_PAGE_SIZE = 50; // Used if Instagram rejects the larger size
  const MIN_INTERVAL = 400; // Minimum ms between the starts of two requests for the same list
  const RETRY_WAITS = [30, 60, 120]; // Seconds to wait when Instagram says to slow down
  const ROWS_PER_CHUNK = 100; // Rows drawn at a time, so huge lists stay responsive
  // Browser storage keys. Everything saved here stays on this device.
  const LS_USERNAME = "ig_followcheck_last_username";
  const LS_HIDDEN = "ig_followcheck_hidden";
  const LS_HIDE_VERIFIED = "ig_followcheck_hide_verified";
  const LS_SNAPSHOT = "ig_followcheck_snapshot_"; // + user ID
  // First path segments on instagram.com that are not usernames
  const NOT_USERNAMES = ["explore", "reels", "reel", "direct", "accounts", "stories", "p", "tv", "about", "legal", "your_activity", "notifications", "create", "web", "api", "graphql"];

  // === STARTUP CHECKS ===
  if (location.hostname !== "www.instagram.com") {
    if (confirm("IG Follow Checker only works on Instagram. Open Instagram now?\n\nOnce it loads, click the bookmark again.")) {
      location.href = HOME + "/";
    }
    return;
  }

  // Clicking the bookmark again while the popup is open should not open a second one
  if (document.getElementById("ig-follow-checker")) return;

  // === UTILITY FUNCTIONS ===
  function readStore(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  }

  function writeStore(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch { return false; }
  }

  // Wait, but stop early if the popup is closed
  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) { reject(new DOMException("Stopped", "AbortError")); return; }
      const onAbort = () => { clearTimeout(timer); reject(new DOMException("Stopped", "AbortError")); };
      const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  // Extract username from an Instagram profile URL (e.g. /username/ or /username/followers/)
  function usernameFromPage() {
    const m = location.pathname.match(/^\/([A-Za-z0-9._]+)(?:\/(?:followers|following|reels|tagged|saved))?\/?$/);
    return m && !NOT_USERNAMES.includes(m[1].toLowerCase()) ? m[1] : "";
  }

  // The logged-in account's own user ID, which Instagram keeps in a readable cookie
  function ownUserId() {
    const m = document.cookie.match(/(?:^|;\s*)ds_user_id=(\d+)/);
    return m ? m[1] : "";
  }

  // === INSTAGRAM REQUESTS ===
  // Fetch JSON from Instagram's API using your existing login session
  // SECURITY NOTE: Uses "credentials: include" to send your Instagram cookies
  // This only makes requests to instagram.com - verify in DevTools Network tab
  async function fetchJson(url, signal) {
    const res = await fetch(url, {
      credentials: "include",
      headers: { "X-IG-App-ID": IG_APP_ID, "X-Requested-With": "XMLHttpRequest" },
      signal: signal,
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error("HTTP " + res.status + " from " + url + "\n" + text.slice(0, 200));
      err.status = res.status;
      err.body = text;
      throw err;
    }
    try { return JSON.parse(text); }
    catch { throw new Error("Instagram returned a web page instead of data from " + url); }
  }

  // Convert Instagram username to user ID by reading it from the profile page HTML
  // Page requested: https://www.instagram.com/<username>/
  async function getUserId(username, signal) {
    const url = HOME + "/" + encodeURIComponent(username) + "/";
    const res = await fetch(url, { credentials: "include", headers: { Accept: "text/html" }, signal: signal });
    if (!res.ok) throw new Error("HTTP " + res.status + " loading profile page for @" + username);
    const html = await res.text();
    // Both patterns identify the profile being viewed, not the logged-in user
    const m = html.match(/profilePage_(\d+)/) || html.match(/"profile_id":"(\d+)"/);
    if (!m) {
      throw new Error('Could not find userId for "' + username + '". Check the username and that you are logged in.');
    }
    return m[1];
  }

  // Username and follower/following totals. Optional: returns null if Instagram won't say.
  async function getUserInfo(userId, signal) {
    try {
      const json = await fetchJson(HOME + "/api/v1/users/" + userId + "/info/", signal);
      return (json && json.user) || null;
    } catch (err) {
      if (signal.aborted) throw err;
      return null;
    }
  }

  // Fetch all followers or following using Instagram's paginated friendships API
  // API endpoint: https://www.instagram.com/api/v1/friendships/<userId>/<followers|following>/
  // Each page needs the cursor from the one before, so a single list cannot be split up.
  // RATE LIMITING: one request at a time per list, spaced out, and it backs off when asked to.
  async function fetchAllUsers(opts) {
    const signal = opts.signal;
    const seen = new Set();
    const cursors = new Set();
    const results = [];
    let cursor = "";
    let pageSize = PAGE_SIZE;
    let retries = 0;

    while (true) {
      const started = Date.now();
      let json;
      try {
        json = await fetchJson(
          HOME + "/api/v1/friendships/" + opts.userId + "/" + opts.kind + "/?count=" + pageSize +
          (cursor ? "&max_id=" + encodeURIComponent(cursor) : ""), signal);
      } catch (err) {
        if (signal.aborted) throw err;
        // A plain 400 may just mean the page size is too big. Account warnings must not be retried.
        const warned = /feedback_required|challenge|checkpoint/.test(err.body || "");
        if (err.status === 400 && !warned && pageSize !== SMALL_PAGE_SIZE) {
          pageSize = SMALL_PAGE_SIZE;
          await sleep(MIN_INTERVAL, signal);
          continue;
        }
        if ((err.status === 429 || err.status >= 500) && !warned && retries < RETRY_WAITS.length) {
          const wait = RETRY_WAITS[retries++];
          opts.onWait(wait);
          await sleep(wait * 1000, signal);
          opts.onWait(0);
          continue;
        }
        throw err;
      }
      if (!json || !Array.isArray(json.users)) {
        throw new Error("Unexpected API response (possibly rate limited).");
      }
      retries = 0;

      for (const user of json.users) {
        const id = String(user.pk || user.id || user.username);
        if (seen.has(id)) continue;
        seen.add(id);
        results.push({
          id: id,
          username: user.username,
          full_name: user.full_name || "",
          verified: !!user.is_verified,
          pic: user.profile_pic_url || "",
        });
      }

      // Instagram omits next_max_id on the last page
      cursor = json.next_max_id ? String(json.next_max_id) : "";
      opts.onProgress(results.length);
      if (!cursor) return results;
      if (cursors.has(cursor)) {
        throw new Error("Instagram repeated a page, so the list would be incomplete. Try again later.");
      }
      cursors.add(cursor);

      // Time spent waiting for the response counts towards the gap between requests
      const pause = MIN_INTERVAL - (Date.now() - started);
      if (pause > 0) await sleep(pause, signal);
    }
  }

  // === COMPARING LISTS ===
  // Find users in list A that are NOT in list B (set difference)
  function diffById(a, b) {
    const ids = new Set(b.map((x) => x.id));
    return a.filter((x) => !ids.has(x.id));
  }

  // Instagram's totals can include deactivated accounts, so allow a small gap
  function isCutShort(found, total) {
    return typeof total === "number" && total - found > Math.max(5, total * 0.02);
  }

  // Compare followers with the last run saved in this browser, then save this run.
  // People who left stay listed (with the date it was noticed) until they follow again.
  function updateSnapshot(userId, followers, complete) {
    const key = LS_SNAPSHOT + userId;
    const saved = readStore(key, null);
    const prev = saved && Array.isArray(saved.followers) ? saved : null;
    const current = new Set(followers.map((x) => x.id));
    let lost = ((prev && prev.lost) || []).filter((x) => !current.has(x.id));
    // An incomplete list would make people look like they unfollowed, so don't compare or save it
    if (!complete) return { since: prev && prev.time, lost: lost, saved: true };

    if (prev) {
      const known = new Set(lost.map((x) => x.id));
      const gone = prev.followers
        .filter((x) => !current.has(x[0]) && !known.has(x[0]))
        .map((x) => ({ id: x[0], username: x[1], full_name: "", time: Date.now() }));
      lost = gone.concat(lost).slice(0, 1000);
    }
    const ok = writeStore(key, {
      time: Date.now(),
      followers: followers.map((x) => [x.id, x.username]),
      lost: lost,
    });
    return { since: prev && prev.time, lost: lost, saved: ok };
  }

  // === EXPORT ===
  // Convert user list to CSV format with proper escaping
  function toCSV(rows) {
    const esc = (s) => '"' + String(s || "").replaceAll('"', '""') + '"';
    return [["username", "full_name"]]
      .concat(rows.map((r) => [r.username, r.full_name]))
      .map((r) => r.map(esc).join(","))
      .join("\n");
  }

  // NO DATA IS UPLOADED - this creates a file locally in your browser
  function downloadText(filename, text, mime) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: mime }));
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // === UI ===
  function el(tag, css, text) {
    const e = document.createElement(tag);
    if (css) e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
  }

  function makeBtn(label, onClick, css) {
    const b = el("button", "background:#222;color:#eee;border:1px solid #444;border-radius:10px;padding:8px 10px;cursor:pointer;font:13px system-ui;" + (css || ""), label);
    b.type = "button";
    b.onclick = onClick;
    return b;
  }

  const BAR = "display:flex;gap:8px;padding:10px 12px;flex-wrap:wrap;align-items:center;background:#0c0c0c;flex-shrink:0;";

  // Dark popup on top of the current Instagram page
  function createModal() {
    const overlay = el("div",
      "position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:999999;display:flex;" +
      "align-items:center;justify-content:center;font:14px system-ui;color:#eee;");
    overlay.id = "ig-follow-checker";
    const box = el("div",
      "width:min(900px,94vw);height:min(720px,90vh);background:#111;border-radius:12px;" +
      "display:flex;flex-direction:column;overflow:hidden;border:1px solid #333;");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "IG Follow Checker");

    const header = el("div", BAR + "flex-wrap:nowrap;");
    const status = el("span", "color:#bbb;font-size:13px;flex:1;min-width:0;");
    status.setAttribute("role", "status");
    const close = makeBtn("✕", closeModal);
    close.setAttribute("aria-label", "Close");
    header.append(el("strong", "white-space:nowrap;", "IG Follow Checker"), status, close);

    const progress = el("div", "height:3px;background:#222;flex-shrink:0;");
    const fill = el("div", "height:100%;width:0;background:#0095f6;transition:width .2s;");
    progress.append(fill);

    const warning = el("div", "display:none;padding:10px 12px;background:#3a2a00;color:#ffd98a;font-size:13px;line-height:1.4;flex-shrink:0;");
    const tabs = el("div", BAR);
    const filters = el("div", BAR + "display:none;border-top:1px solid #222;");
    const list = el("div", "flex:1;overflow:auto;padding:4px 12px;min-height:0;overflow-wrap:anywhere;");
    const actions = el("div", BAR + "border-top:1px solid #222;");
    const footer = el("div", "padding:0 12px 10px;background:#0c0c0c;color:#999;font-size:12px;flex-shrink:0;", "v" + VERSION + " · ");
    const update = el("a", "color:#7cc4ff;", "Check for updates");
    update.href = UPDATE_URL;
    update.target = "_blank";
    update.rel = "noopener noreferrer";
    footer.append(update);

    box.append(header, progress, warning, tabs, filters, list, actions, footer);
    overlay.append(box);
    document.body.append(overlay);
    return { overlay, status, fill, warning, tabs, filters, list, actions, close };
  }

  let controller = null; // Stops the current run's requests

  function closeModal() {
    if (controller) controller.abort();
    document.removeEventListener("keydown", onKey, true);
    ui.overlay.remove();
  }

  // Keep key presses in the popup from triggering Instagram's shortcuts; Escape closes it
  function onKey(e) {
    if (!ui.overlay.isConnected) { document.removeEventListener("keydown", onKey, true); return; }
    if (e.key === "Escape") { e.stopPropagation(); closeModal(); }
  }

  const ui = createModal();
  document.addEventListener("keydown", onKey, true);
  ui.close.focus();

  function showWarning(text) {
    ui.warning.textContent = text;
    ui.warning.style.display = text ? "block" : "none";
  }

  // One person: photo, link to profile, and an optional Hide/Unhide button
  function makeRow(user, tab, onToggle) {
    const row = el("div", "display:flex;gap:10px;align-items:center;padding:7px 0;border-bottom:1px solid #1e1e1e;");
    const link = el("a", "display:flex;gap:10px;align-items:center;flex:1;min-width:0;color:#eee;text-decoration:none;");
    link.href = HOME + "/" + encodeURIComponent(user.username) + "/";
    link.target = "_blank";
    link.rel = "noopener noreferrer";

    const photo = el("div", "width:36px;height:36px;border-radius:50%;background:#333;overflow:hidden;flex-shrink:0;");
    if (user.pic) {
      const img = el("img", "width:100%;height:100%;object-fit:cover;display:block;");
      img.loading = "lazy";
      img.alt = "";
      img.onerror = () => img.remove();
      img.src = user.pic;
      photo.append(img);
    }

    const names = el("div", "min-width:0;");
    names.append(el("div", "font-weight:600;", "@" + user.username + (user.verified ? " ✓" : "")));
    const detail = user.time ? "Noticed " + new Date(user.time).toLocaleDateString() : user.full_name;
    if (detail) names.append(el("div", "color:#aaa;font-size:13px;", detail));
    link.append(photo, names);
    row.append(link);

    if (tab.toggle) {
      const b = makeBtn(tab.toggle, () => onToggle(user), "padding:5px 9px;");
      b.setAttribute("aria-label", tab.toggle + " @" + user.username);
      row.append(b);
    }
    return row;
  }

  // Draw the results: tabs, search, list and export buttons
  function showResults(data, rerun) {
    let active = "notBack";
    let query = "";
    let hideVerified = readStore(LS_HIDE_VERIFIED, false) === true;
    const stored = readStore(LS_HIDDEN, []);
    const hidden = new Set(Array.isArray(stored) ? stored : []);

    const search = el("input", "flex:1;min-width:140px;background:#1a1a1a;color:#eee;border:1px solid #444;border-radius:10px;padding:8px 10px;font:14px system-ui;");
    search.type = "search";
    search.placeholder = "Search names";
    search.setAttribute("aria-label", "Search names");
    search.oninput = () => { query = search.value.trim().toLowerCase().replace(/^@/, ""); drawList(); };

    const verifiedLabel = el("label", "display:flex;gap:6px;align-items:center;font-size:13px;cursor:pointer;color:#eee;");
    const verifiedBox = el("input");
    verifiedBox.type = "checkbox";
    verifiedBox.checked = hideVerified;
    verifiedBox.onchange = () => {
      hideVerified = verifiedBox.checked;
      writeStore(LS_HIDE_VERIFIED, hideVerified);
      draw();
    };
    verifiedLabel.append(verifiedBox, "Hide verified accounts");
    ui.filters.replaceChildren(search, verifiedLabel);
    ui.filters.style.display = "flex";

    const mine = data.isMe;
    function getTabs() {
      const shown = data.dontFollowMeBack.filter((x) => !hidden.has(x.id) && !(hideVerified && x.verified));
      const tabs = [
        { key: "notBack", label: mine ? "Don't follow me back" : "Don't follow them back", rows: shown, toggle: "Hide", empty: "Everyone here follows back." },
        { key: "iDont", label: mine ? "I don't follow back" : "They don't follow back", rows: data.iDontFollowBack, empty: "Nobody here." },
        { key: "unfollowed", label: "Unfollowed", rows: data.unfollowed, empty: data.since
          ? "Nobody has unfollowed since your first check in this browser."
          : "This was the first check in this browser. Next time, anyone who has unfollowed will show up here." },
        { key: "followers", label: "Followers", rows: data.followers, empty: "No followers." },
        { key: "following", label: "Following", rows: data.followings, empty: "Not following anyone." },
      ];
      const hiddenRows = data.dontFollowMeBack.filter((x) => hidden.has(x.id));
      if (hiddenRows.length) tabs.push({ key: "hidden", label: "Hidden", rows: hiddenRows, toggle: "Unhide", empty: "" });
      return tabs;
    }

    function currentTab() {
      const tabs = getTabs();
      return tabs.find((t) => t.key === active) || tabs[0];
    }

    function visibleRows(tab) {
      return query
        ? tab.rows.filter((x) => (x.username + " " + x.full_name).toLowerCase().includes(query))
        : tab.rows;
    }

    function toggleHidden(user) {
      if (hidden.has(user.id)) hidden.delete(user.id);
      else hidden.add(user.id);
      writeStore(LS_HIDDEN, Array.from(hidden));
      const top = ui.list.scrollTop;
      const count = ui.list.childElementCount;
      draw(count);
      ui.list.scrollTop = top;
    }

    function drawTabs() {
      const now = currentTab();
      active = now.key;
      ui.tabs.replaceChildren(...getTabs().map((t) => {
        const on = t.key === active;
        const b = makeBtn(t.label + " (" + t.rows.length.toLocaleString() + ")", () => { active = t.key; draw(); ui.list.scrollTop = 0; },
          "border-radius:999px;padding:6px 11px;" + (on ? "background:#eee;color:#111;border-color:#eee;" : ""));
        b.setAttribute("aria-pressed", String(on));
        return b;
      }));
      verifiedLabel.style.display = active === "notBack" ? "flex" : "none";
    }

    // Only draws what's needed, and adds more rows as you scroll
    function drawList(minRows) {
      const tab = currentTab();
      const rows = visibleRows(tab);
      let drawn = 0;
      const more = (n) => {
        ui.list.append(...rows.slice(drawn, drawn + n).map((x) => makeRow(x, tab, toggleHidden)));
        drawn += n;
      };
      ui.list.replaceChildren();
      if (!rows.length) ui.list.append(el("p", "color:#aaa;padding:16px 0;margin:0;", query ? "No matches." : tab.empty));
      more(Math.max(ROWS_PER_CHUNK, minRows || 0));
      ui.list.onscroll = () => {
        if (drawn < rows.length && ui.list.scrollTop + ui.list.clientHeight > ui.list.scrollHeight - 600) more(ROWS_PER_CHUNK);
      };
    }

    function draw(minRows) { drawTabs(); drawList(minRows); }

    // PRIVACY NOTE: Copy/download work locally - no data is sent anywhere
    // They export what the current tab shows, including any search
    const exportRows = () => visibleRows(currentTab()).map((x) => ({ username: x.username, full_name: x.full_name }));
    const copyBtn = (label, format) => {
      const b = makeBtn(label, async () => {
        try { await navigator.clipboard.writeText(format(exportRows())); b.textContent = "Copied!"; }
        catch { b.textContent = "Couldn't copy"; }
        setTimeout(() => { b.textContent = label; }, 1500);
      });
      return b;
    };
    ui.actions.replaceChildren(
      copyBtn("Copy @usernames", (rows) => rows.map((r) => "@" + r.username).join("\n")),
      copyBtn("Copy JSON", (rows) => JSON.stringify(rows, null, 2)),
      makeBtn("Download CSV", () => downloadText(data.username + "-" + active + ".csv", toCSV(exportRows()), "text/csv")),
      ...rerun);
    draw();
  }

  // Buttons for starting another run
  function rerunButtons(target, againLabel) {
    const buttons = [
      makeBtn(againLabel, () => run(target)),
      makeBtn("Change user", () => {
        const name = askUsername();
        if (name) run({ username: name });
      }),
    ];
    const me = ownUserId();
    if (me && target.userId !== me) buttons.push(makeBtn("Check my account", () => run({ userId: me })));
    return buttons;
  }

  function askUsername() {
    const last = readLastUsername();
    const name = (prompt("Instagram username to check:", last) || "").trim().replace(/^@/, "");
    if (name) { try { localStorage.setItem(LS_USERNAME, name); } catch {} }
    return name;
  }

  function readLastUsername() {
    try { return localStorage.getItem(LS_USERNAME) || ""; }
    catch { return ""; }
  }

  // === MAIN EXECUTION FUNCTION ===
  // target is { username } or { userId }
  async function run(target) {
    if (controller) controller.abort();
    const mine = new AbortController();
    controller = mine;
    const signal = mine.signal;

    ui.tabs.replaceChildren();
    ui.list.replaceChildren();
    ui.actions.replaceChildren();
    ui.filters.style.display = "none";
    ui.fill.style.width = "0";
    showWarning("");

    try {
      // Step 1: Work out whose lists to load
      ui.status.textContent = "Finding account…";
      let username = target.username || "";
      const userId = target.userId || await getUserId(username, signal);
      const info = await getUserInfo(userId, signal);
      if (info && info.username) username = info.username;
      const isMe = userId === ownUserId();
      if (!username) username = isMe ? "me" : userId;

      // Step 2: Load both lists at the same time
      const total = {
        followers: info && typeof info.follower_count === "number" ? info.follower_count : null,
        following: info && typeof info.following_count === "number" ? info.following_count : null,
      };
      const count = { followers: 0, following: 0 };
      const waiting = { followers: 0, following: 0 };
      const part = (kind) => count[kind].toLocaleString() + (total[kind] === null ? "" : " of " + total[kind].toLocaleString());
      const showProgress = () => {
        const wait = Math.max(waiting.followers, waiting.following);
        ui.status.textContent = "@" + username + ": followers " + part("followers") + ", following " + part("following") +
          (wait ? ". Instagram asked to slow down, continuing in " + wait + "s…" : "…");
        const all = (total.followers || 0) + (total.following || 0);
        if (all) ui.fill.style.width = Math.min(100, (count.followers + count.following) / all * 100) + "%";
      };
      showProgress();
      const load = (kind) => fetchAllUsers({
        userId: userId,
        kind: kind,
        signal: signal,
        onProgress: (n) => { count[kind] = n; showProgress(); },
        onWait: (s) => { waiting[kind] = s; showProgress(); },
      });
      const [followers, followings] = await Promise.all([load("followers"), load("following")]);

      // Step 3: Warn if Instagram held people back, because the comparison would be wrong
      const shortFollowers = isCutShort(followers.length, total.followers);
      const shortFollowing = isCutShort(followings.length, total.following);
      const problems = [];
      if (shortFollowers) problems.push(followers.length.toLocaleString() + " of " + total.followers.toLocaleString() + " followers");
      if (shortFollowing) problems.push(followings.length.toLocaleString() + " of " + total.following.toLocaleString() + " following");

      // Step 4: Compare
      const snapshot = updateSnapshot(userId, followers, !shortFollowers);
      const data = {
        username, userId, isMe, followers, followings,
        dontFollowMeBack: diffById(followings, followers),
        iDontFollowBack: diffById(followers, followings),
        unfollowed: snapshot.lost,
        since: snapshot.since,
      };
      // Available in the DevTools console as window.igFollowCheck
      window.igFollowCheck = data;

      // Step 5: Show the results
      const notes = [];
      if (problems.length) notes.push("Instagram only returned " + problems.join(" and ") + ", so some people may be in the wrong list. Try again later.");
      if (!snapshot.saved) notes.push("Your browser's storage is full, so this check couldn't be saved for spotting unfollowers.");
      showWarning(notes.join(" "));
      ui.fill.style.width = "100%";
      ui.status.textContent = "@" + username + (data.since ? " · last checked " + new Date(data.since).toLocaleDateString() : "");
      showResults(data, rerunButtons({ userId: userId }, "Run again"));
    } catch (err) {
      const stopped = signal.aborted;
      mine.abort(); // If one list failed, stop loading the other
      if (stopped) return;
      ui.status.textContent = "Something went wrong";
      const msg = el("pre", "white-space:pre-wrap;color:#eee;font:13px ui-monospace,monospace;", (err && err.message) || String(err));
      ui.list.replaceChildren(msg);
      ui.actions.replaceChildren(...rerunButtons(target, "Try again"));
    }
  }

  // Start: the profile you're viewing, otherwise your own account, otherwise ask
  const fromPage = usernameFromPage();
  const me = ownUserId();
  if (fromPage) {
    run({ username: fromPage });
  } else if (me) {
    run({ userId: me });
  } else {
    const name = askUsername();
    if (name) run({ username: name });
    else closeModal();
  }
})();
`;


export function makeBookmarklet(code: string) {
    // Remove leading javascript:
    let s = code.replace(/^javascript:\s*/i, "");
  
    // Remove /* ... */ comments safely
    s = s.replace(/\/\*[\s\S]*?\*\//g, "");
  
    // Remove // comments only when they're actual comments (start of line or preceded by whitespace)
    s = s.replace(/(^|\s)\/\/.*$/gm, "$1");
  
    // Collapse whitespace
    s = s.replace(/\s+/g, " ").trim();
  
    return `javascript:${s}`;
  }
  
  
  