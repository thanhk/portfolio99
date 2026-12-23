// IG Follow Checker v1.2.2 – Last updated 2026-12-23
// This bookmarklet runs entirely in your browser and makes requests only to Instagram's own APIs.
// No data is sent to external servers. You can verify this by checking the Network tab in DevTools.
export const igFollowCheckerSource = String.raw`
javascript:(async function () {
  // === CONFIGURATION ===
  const IG_APP_ID = "936619743392459"; // Public app ID that Instagram's own website sends
  const PAGE_SIZE = 50; // Number of users to request per page (Instagram may return fewer)
  const LS_KEY = "ig_followcheck_last_username"; // LocalStorage key for caching username

  // === UTILITY FUNCTIONS ===
  // Sleep function to add delays between requests (rate limiting)
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Extract username from Instagram profile URL (e.g., /username/)
  function pickUsernameFromProfileUrl() {
    const m = location.pathname.match(/^\/([A-Za-z0-9._]+)\/$/);
    return m ? m[1] : "";
  }

  // Retrieve last used username from browser's local storage
  function getCachedUsername() {
    try { return localStorage.getItem(LS_KEY) || ""; }
    catch { return ""; }
  }

  // Save username to browser's local storage for convenience
  function setCachedUsername(u) {
    try { localStorage.setItem(LS_KEY, u); } catch {}
  }

  // Determine which Instagram username to analyze
  // Priority: 1) User input (if forcePrompt), 2) Current page URL, 3) Cached username
  async function resolveUsername(opts) {
    opts = opts || {};
    const forcePrompt = !!opts.forcePrompt;

    const fromPage = pickUsernameFromProfileUrl();
    const cached = getCachedUsername();

    if (!forcePrompt) {
      if (fromPage) { setCachedUsername(fromPage); return fromPage; }
      if (cached) return cached;
    }

    const suggested = fromPage || cached || "";
    const entered = (prompt("Instagram username to check:", suggested) || "").trim();
    if (!entered) throw new Error("No username provided.");
    setCachedUsername(entered);
    return entered;
  }

  // Fetch JSON from Instagram's API using your existing login session
  // SECURITY NOTE: Uses "credentials: include" to send your Instagram cookies
  // This only makes requests to instagram.com - verify in DevTools Network tab
  async function fetchJson(url) {
    const res = await fetch(url, {
      credentials: "include",
      headers: { "X-IG-App-ID": IG_APP_ID, "X-Requested-With": "XMLHttpRequest" },
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error("HTTP " + res.status + " from " + url + "\n" + text.slice(0, 200));
    }
    try { return JSON.parse(text); }
    catch {
      throw new Error("Instagram returned a web page instead of data from " + url);
    }
  }

  // Convert Instagram username to user ID by reading it from the profile page HTML
  // (Instagram removed the /web/search/topsearch/ API this used to rely on)
  // Page requested: https://www.instagram.com/<username>/
  async function getUserId(username) {
    const url = "https://www.instagram.com/" + encodeURIComponent(username) + "/";
    const res = await fetch(url, { credentials: "include", headers: { Accept: "text/html" } });
    if (!res.ok) throw new Error("HTTP " + res.status + " loading profile page for @" + username);
    const html = await res.text();
    // Both patterns identify the profile being viewed, not the logged-in user
    const m = html.match(/profilePage_(\d+)/) || html.match(/"profile_id":"(\d+)"/);
    if (!m) {
      throw new Error('Could not find userId for "' + username + '". Check the username and that you are logged in.');
    }
    return m[1];
  }

  // Fetch all followers or following using Instagram's paginated friendships API
  // RATE LIMITING: Adds a 400ms delay between requests to avoid overwhelming Instagram
  // API endpoint: https://www.instagram.com/api/v1/friendships/<userId>/<followers|following>/
  async function fetchAllUsers(opts) {
    let cursor = ""; // Pagination cursor
    const results = [];

    while (true) {
      const url =
        "https://www.instagram.com/api/v1/friendships/" + opts.userId + "/" + opts.kind +
        "/?count=" + PAGE_SIZE +
        (cursor ? "&max_id=" + encodeURIComponent(cursor) : "");

      const json = await fetchJson(url);
      if (!json || !Array.isArray(json.users)) {
        throw new Error("Unexpected API response (possibly rate limited).");
      }

      // Extract username and full name from each user
      for (let i = 0; i < json.users.length; i++) {
        const user = json.users[i];
        results.push({ username: user.username, full_name: user.full_name });
      }

      // Instagram omits next_max_id on the last page
      const next = json.next_max_id ? String(json.next_max_id) : "";
      if (next && next === cursor) {
        throw new Error("Instagram repeated a page, so the list would be incomplete. Try again later.");
      }
      cursor = next;

      if (opts.onProgress) opts.onProgress(results.length, !!cursor);
      if (!cursor) return results;

      await sleep(400);
    }
  }

  // Remove duplicate users from list (by username)
  function uniqueByUsername(list) {
    const seen = new Set();
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const u = list[i].username;
      if (!seen.has(u)) { seen.add(u); out.push(list[i]); }
    }
    return out;
  }

  // Find users in list A that are NOT in list B (set difference)
  // Used to find: who doesn't follow back, who you don't follow back
  function diffByUsername(a, b) {
    const bSet = new Set(b.map((x) => x.username));
    return a.filter((x) => !bSet.has(x.username));
  }

  // Convert user list to CSV format with proper escaping
  function toCSV(rows) {
    const esc = (s) => '"' + String(s || "").replaceAll('"', '""') + '"';
    const lines = [ ["username", "full_name"].map(esc).join(",") ];
    for (let i = 0; i < rows.length; i++) {
      lines.push([rows[i].username, rows[i].full_name].map(esc).join(","));
    }
    return lines.join("\n");
  }

  // Trigger browser download of text file
  // NO DATA IS UPLOADED - this creates a file locally in your browser
  function downloadText(filename, text, mime) {
    const blob = new Blob([text], { type: mime || "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // === UI CREATION ===
  // Create dark-themed modal overlay to display results
  // This adds elements to the current Instagram page (doesn't open new windows/tabs)
  function createModal() {
    const overlay = document.createElement("div");
    overlay.style.cssText =
      "position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:999999;" +
      "display:flex;align-items:center;justify-content:center;font-family:system-ui;";

    const box = document.createElement("div");
    box.style.cssText =
      "width:min(900px,92vw);height:min(720px,88vh);background:#111;color:#eee;" +
      "border-radius:12px;display:flex;flex-direction:column;overflow:hidden;border:1px solid #222;";

    const header = document.createElement("div");
    header.style.cssText =
      "padding:12px 14px;display:flex;gap:10px;align-items:center;" +
      "border-bottom:1px solid #222;background:#0c0c0c;";

    const title = document.createElement("strong");
    title.textContent = "IG Follow Checker";

    const status = document.createElement("span");
    status.style.cssText = "opacity:.8;font-size:13px;";

    const close = document.createElement("button");
    close.textContent = "✕";
    close.style.cssText =
      "margin-left:auto;background:#222;color:#eee;border:1px solid #333;border-radius:8px;" +
      "padding:6px 10px;cursor:pointer;";
    close.onclick = () => overlay.remove();

    header.append(title, status, close);

    const tabs = document.createElement("div");
    tabs.style.cssText =
      "display:flex;gap:8px;padding:10px 12px;border-bottom:1px solid #222;background:#0c0c0c;flex-wrap:wrap;";

    const list = document.createElement("pre");
    list.style.cssText =
      "flex:1;margin:0;padding:12px;overflow:auto;white-space:pre-wrap;word-break:break-word;background:#111;";

    const actions = document.createElement("div");
    actions.style.cssText =
      "padding:10px 12px;border-top:1px solid #222;background:#0c0c0c;display:flex;gap:8px;flex-wrap:wrap;";

    box.append(header, tabs, list, actions);
    overlay.append(box);
    document.body.append(overlay);

    return { overlay, status, tabs, list, actions };
  }

  const ui = createModal();

  // Create styled button element
  function makeBtn(label, onClick, pill) {
    const b = document.createElement("button");
    b.textContent = label;
    b.onclick = onClick;
    b.style.cssText = pill
      ? "background:#1a1a1a;color:#eee;border:1px solid #333;border-radius:999px;padding:6px 10px;cursor:pointer;font-size:13px;"
      : "background:#222;color:#eee;border:1px solid #333;border-radius:10px;padding:8px 10px;cursor:pointer;font-size:13px;";
    return b;
  }

  // Display a tab's content (list of users) with export/action buttons
  function renderTab(name, rows, run) {
    ui.list.textContent =
      name + " (" + rows.length + ")\n\n" +
      rows.map((r) => "@" + r.username + (r.full_name ? " — " + r.full_name : "")).join("\n");

    ui.actions.innerHTML = "";
    // PRIVACY NOTE: Copy/download buttons work locally - no data is sent anywhere
    ui.actions.appendChild(makeBtn("Copy JSON", () => navigator.clipboard.writeText(JSON.stringify(rows, null, 2))));
    ui.actions.appendChild(makeBtn("Copy @usernames", () => navigator.clipboard.writeText(rows.map((r) => "@" + r.username).join("\n"))));
    ui.actions.appendChild(makeBtn("Download CSV", () => downloadText(name + ".csv", toCSV(rows), "text/csv")));
    ui.actions.appendChild(makeBtn("Run again", () => run()));
    ui.actions.appendChild(makeBtn("Change user", () => run({ forcePrompt: true })));
  }

  // Create tab buttons for switching between different views
  function setTabs(tabDefs) {
    ui.tabs.innerHTML = "";
    for (let i = 0; i < tabDefs.length; i++) {
      ui.tabs.appendChild(makeBtn(tabDefs[i].label, tabDefs[i].onClick, true));
    }
  }

  // === MAIN EXECUTION FUNCTION ===
  // Orchestrates the entire process: get username → fetch data → compare → display
  async function run(opts) {
    try {
      // Step 1: Determine which username to check
      ui.status.textContent = "Resolving username…";
      const username = await resolveUsername(opts);

      // Step 2: Convert username to Instagram user ID
      ui.status.textContent = "Finding userId for @" + username + "…";
      const userId = await getUserId(username);

      // Step 3: Fetch all followers (paginated)
      ui.status.textContent = "Fetching followers…";
      const followersRaw = await fetchAllUsers({
        userId: userId,
        kind: "followers",
        onProgress: (count, hasNext) => {
          ui.status.textContent = "Followers: " + count + (hasNext ? " (loading…)" : "");
        },
      });

      // Step 4: Fetch all following (paginated)
      ui.status.textContent = "Fetching following…";
      const followingsRaw = await fetchAllUsers({
        userId: userId,
        kind: "following",
        onProgress: (count, hasNext) => {
          ui.status.textContent = "Following: " + count + (hasNext ? " (loading…)" : "");
        },
      });

      // Step 5: Remove duplicates
      const followers = uniqueByUsername(followersRaw);
      const followings = uniqueByUsername(followingsRaw);

      // Step 6: Calculate differences (who doesn't follow back, etc.)
      const dontFollowMeBack = diffByUsername(followings, followers);
      const iDontFollowBack = diffByUsername(followers, followings);

      // Step 7: Store results in global variable for console access
      // You can access this in DevTools console: window.igFollowCheck
      window.igFollowCheck = {
        username, userId, followers, followings, dontFollowMeBack, iDontFollowBack
      };

      ui.status.textContent = "Done for @" + username + ". (window.igFollowCheck)";

      // Step 8: Create tabs for different views
      setTabs([
        { label: "Don't follow me back (" + dontFollowMeBack.length + ")", onClick: () => renderTab("dontFollowMeBack", dontFollowMeBack, run) },
        { label: "I don't follow back (" + iDontFollowBack.length + ")", onClick: () => renderTab("iDontFollowBack", iDontFollowBack, run) },
        { label: "Followers (" + followers.length + ")", onClick: () => renderTab("followers", followers, run) },
        { label: "Following (" + followings.length + ")", onClick: () => renderTab("followings", followings, run) },
      ]);

      // Step 9: Display first tab by default
      renderTab("dontFollowMeBack", dontFollowMeBack, run);
    } catch (err) {
      // Error handling: Display error message with stack trace
      ui.status.textContent = "Error";
      ui.list.textContent = (err && err.stack) ? err.stack : String(err);
      ui.actions.innerHTML = "";
      ui.actions.appendChild(makeBtn("Try again", () => run()));
      ui.actions.appendChild(makeBtn("Change user", () => run({ forcePrompt: true })));
    }
  }

  // Start the bookmarklet when clicked
  run();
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
  
  
  