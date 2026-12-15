/*
 * NEXA — interfaz de la red social.
 * Rutas (hash): #/  #/search  #/reels  #/messages  #/messages/:id
 *               #/notifications  #/u/:usuario  #/p/:id  #/edit
 */
(() => {
  "use strict";

  const view = document.getElementById("view");
  let api = null;
  let me = null;
  let routeToken = 0;
  let cleanup = null;
  let badgeTimer = null;
  let listening = false;
  let storyGroups = [];

  // ---------------------------------------------------------------- helpers
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  const I18N = window.NexaI18n;
  const t = (k, v) => I18N.t(k, v);
  const trButton = () => `<button type="button" class="link tr-btn" data-tr>${t("see_translation")}</button>`;
  const statHtml = (key, n) => esc(t(key, { n })).replace(String(n), `<strong>${n}</strong>`);
  function setLikes(art, p) {
    $$("[data-likes]", art).forEach((el) => { el.textContent = p.like_count; });
    $$("[data-likes-text]", art).forEach((el) => { el.textContent = t("likes_count", { n: p.like_count }); });
  }
  function langPicker() {
    return `<label class="lang-picker">${icon("globe")}<span class="sr-only">${t("language")}</span>
      <select data-lang aria-label="${t("language")}">${Object.entries(I18N.LANGS).map(([c, n]) =>
        `<option value="${c}" ${c === I18N.lang ? "selected" : ""}>${n}</option>`).join("")}</select></label>`;
  }
  function bindLangPicker(root, after) {
    $$("[data-lang]", root).forEach((sel) => sel.addEventListener("change", () => { I18N.setLang(sel.value); after(); }));
  }

  function timeAgo(iso) {
    const sec = Math.max(1, (Date.now() - new Date(iso).getTime()) / 1000);
    if (sec < 60) return t("now");
    const min = sec / 60;
    if (min < 60) return `${Math.floor(min)} ${t("min")}`;
    const h = min / 60;
    if (h < 24) return `${Math.floor(h)} ${t("hour")}`;
    const d = h / 24;
    if (d < 7) return `${Math.floor(d)} ${t("day")}`;
    return new Date(iso).toLocaleDateString(I18N.lang, { day: "numeric", month: "short" });
  }

  const ICON = {
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    reels: '<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M3 8h18M8 3l3 5M14 3l3 5"/><path d="m10 11.5 4.5 2.5-4.5 2.5z"/>',
    plus: '<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M12 8v8M8 12h8"/>',
    send: '<path d="M21 3 10 14"/><path d="M21 3 14.5 21l-4.5-7-7-4.5z"/>',
    heart: '<path d="M12 20.5s-8-4.6-8-11A4.5 4.5 0 0 1 12 6.6 4.5 4.5 0 0 1 20 9.5c0 6.4-8 11-8 11z"/>',
    bell: '<path d="M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    comment: '<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z"/>',
    share: '<path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    play: '<path d="M8 5v14l11-7z" fill="currentColor"/>',
    grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    logout: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10"/>',
    mute: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="m17 9 4 6M21 9l-4 6"/>',
    sound: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 8.5a5 5 0 0 1 0 7M19.5 6a8.5 8.5 0 0 1 0 12"/>',
  };
  const icon = (name, cls = "") => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;

  function avatar(p, size = "md") {
    const u = p || {};
    if (u.avatar_url) return `<img class="av av-${size}" src="${esc(u.avatar_url)}" alt="">`;
    return `<span class="av av-${size}" aria-hidden="true">${esc((u.username || "?").charAt(0).toUpperCase())}</span>`;
  }

  function toast(msg, kind = "") {
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.textContent = msg;
    $("#toasts").appendChild(el);
    setTimeout(() => el.classList.add("out"), 2600);
    setTimeout(() => el.remove(), 3000);
  }

  function emptyState(title, text = "", extra = "") {
    return `<div class="empty"><h2>${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ""}${extra}</div>`;
  }

  function paint(tk, html, cls = "") {
    if (tk !== routeToken) return null;
    view.innerHTML = `<div class="page ${cls}">${html}</div>`;
    return view.firstElementChild;
  }

  function go(hash) {
    if (location.hash === hash) route();
    else location.hash = hash;
  }

  // ---------------------------------------------------------------- shell
  const NAV = [
    { key: "home", href: "#/", label: "nav_home", icon: "home" },
    { key: "search", href: "#/search", label: "nav_search", icon: "search" },
    { key: "reels", href: "#/reels", label: "nav_reels", icon: "reels" },
    { key: "messages", href: "#/messages", label: "nav_messages", icon: "send", badge: "messages" },
    { key: "notifications", href: "#/notifications", label: "nav_notifications", icon: "bell", badge: "notifications" },
    { key: "create", label: "nav_create", icon: "plus" },
    { key: "profile", label: "nav_profile", icon: "user" },
  ];

  function navItem(item, withLabel = true) {
    const label = t(item.label);
    const inner = (item.key === "profile" ? avatar(me, "nav") : icon(item.icon)) +
      (withLabel ? `<span class="nav-label">${label}</span>` : "") +
      (item.badge ? `<i class="badge" data-badge="${item.badge}" hidden></i>` : "");
    if (item.key === "create") {
      return `<button type="button" class="nav-item" data-create="post" aria-label="${label}">${inner}</button>`;
    }
    const href = item.key === "profile" ? `#/u/${encodeURIComponent(me.username)}` : item.href;
    return `<a class="nav-item" data-key="${item.key}" href="${href}" aria-label="${label}">${inner}</a>`;
  }

  function renderShell() {
    $("#sideNav").innerHTML = NAV.map((i) => navItem(i)).join("");
    $("#bottomNav").innerHTML = ["home", "search", "create", "reels", "profile"]
      .map((k) => navItem(NAV.find((i) => i.key === k), false)).join("");
    $("#topNav").innerHTML = ["notifications", "messages"]
      .map((k) => navItem(NAV.find((i) => i.key === k), false)).join("");
    $("#modeNote").innerHTML = (api.mode === "demo"
      ? `<span class="dot-live demo"></span><span>${t("mode_demo")}</span>`
      : `<span class="dot-live"></span><span>${t("mode_live")}</span>`);
    $("#langSlot").innerHTML = langPicker();
    bindLangPicker($("#langSlot"), () => { renderShell(); route(); });
  }

  function setActive(hash) {
    let key = "home";
    if (hash.startsWith("#/search")) key = "search";
    else if (hash.startsWith("#/reels")) key = "reels";
    else if (hash.startsWith("#/messages")) key = "messages";
    else if (hash.startsWith("#/notifications")) key = "notifications";
    else if (hash === `#/u/${encodeURIComponent(me.username)}` || hash === "#/edit") key = "profile";
    else if (hash.startsWith("#/u/") || hash.startsWith("#/p/")) key = "";
    $$(".nav-item[data-key]").forEach((a) => a.classList.toggle("active", a.dataset.key === key));
  }

  async function refreshBadges() {
    if (!me) return;
    try {
      const c = await api.unreadCounts();
      $$("[data-badge]").forEach((b) => {
        const n = c[b.dataset.badge] || 0;
        b.hidden = !n;
        b.textContent = n > 9 ? "9+" : String(n);
      });
    } catch (e) { /* sin conexión: se reintenta luego */ }
  }

  // ---------------------------------------------------------------- auth
  function showAuth(mode = "login") {
    document.body.classList.remove("authed");
    const box = $("#auth");
    const signup = mode === "signup";
    box.innerHTML = `
      <div class="auth-card">
        <div class="brand big"><span class="brand-mark">N</span><span class="brand-word">NEXA</span></div>
        <p class="muted center">${t("tagline")}</p>
        ${api.mode === "demo" ? `<div class="notice">${t("demo_notice")}</div>` : ""}
        <form id="authForm" class="stack" novalidate>
          ${signup ? `<label class="field"><span>${t("username")}</span><input name="username" autocomplete="username" required minlength="3" maxlength="24" placeholder="${t("username_ph")}"></label>` : ""}
          <label class="field"><span>${t("email")}</span><input name="email" type="email" autocomplete="email" required placeholder="${t("email_ph")}"></label>
          <label class="field"><span>${t("password")}</span><input name="password" type="password" autocomplete="${signup ? "new-password" : "current-password"}" required minlength="6" placeholder="${t("password_ph")}"></label>
          <p class="form-error" role="alert"></p>
          <button class="btn primary block" type="submit">${signup ? t("create_account") : t("sign_in")}</button>
        </form>
        <p class="switch">${signup
          ? `${t("have_account")} <button type="button" class="link" data-mode="login">${t("sign_in_link")}</button>`
          : `${t("no_account")} <button type="button" class="link" data-mode="signup">${t("sign_up_link")}</button>`}</p>
        <div class="auth-lang">${langPicker()}</div>
      </div>`;
    bindLangPicker(box, () => showAuth(mode));
    $("[data-mode]", box).onclick = (e) => showAuth(e.target.dataset.mode);
    const form = $("#authForm", box);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const err = $(".form-error", form);
      const btn = $("button[type=submit]", form);
      const data = Object.fromEntries(new FormData(form));
      err.textContent = "";
      if (!data.email || !/^\S+@\S+\.\S+$/.test(data.email)) { err.textContent = t("email_invalid"); return; }
      if (!data.password || data.password.length < 6) { err.textContent = t("password_short"); return; }
      btn.disabled = true;
      try {
        if (signup) {
          const r = await api.signUp(data);
          if (r.needsConfirmation) {
            showAuth("login");
            $(".form-error", $("#auth")).textContent = "";
            $(".notice", $("#auth"))?.remove();
            $("#authForm").insertAdjacentHTML("beforebegin", `<div class="notice ok">${t("check_email")}</div>`);
            return;
          }
        } else {
          await api.signIn(data);
        }
        await enter();
      } catch (ex) {
        err.textContent = ex.message || t("cant_continue");
      } finally {
        btn.disabled = false;
      }
    };
  }

  async function enter() {
    let p = await api.getProfile(api.myId());
    if (!p) { await new Promise((r) => setTimeout(r, 900)); p = await api.getProfile(api.myId()); }
    if (!p) throw new Error(t("profile_missing"));
    me = p;
    $("#auth").innerHTML = "";
    document.body.classList.add("authed");
    renderShell();
    if (!listening) { window.addEventListener("hashchange", route); listening = true; }
    route();
    clearInterval(badgeTimer);
    badgeTimer = setInterval(refreshBadges, 20000);
  }

  async function logout() {
    if (cleanup) { try { cleanup(); } catch (e) { /* nada */ } cleanup = null; }
    clearInterval(badgeTimer);
    await api.signOut();
    me = null;
    view.innerHTML = "";
    history.replaceState(null, "", location.pathname + location.search);
    showAuth("login");
  }

  // ---------------------------------------------------------------- router
  const routes = [
    [/^#\/?$/, viewHome],
    [/^#\/search$/, viewSearch],
    [/^#\/reels$/, viewReels],
    [/^#\/messages$/, (tk) => viewInbox(tk, null)],
    [/^#\/messages\/([^/]+)$/, viewInbox],
    [/^#\/notifications$/, viewNotifications],
    [/^#\/u\/([^/]+)$/, viewProfile],
    [/^#\/p\/([^/]+)$/, viewPost],
    [/^#\/edit$/, viewEdit],
  ];

  async function route() {
    if (!me) return;
    if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
    const tk = ++routeToken;
    const hash = location.hash || "#/";
    const match = routes.find(([re]) => re.test(hash));
    if (!match) { location.hash = "#/"; return; }
    const args = hash.match(match[0]).slice(1).map(decodeURIComponent);
    setActive(hash);
    view.innerHTML = '<div class="page"><div class="loading"><span></span><span></span><span></span></div></div>';
    window.scrollTo(0, 0);
    try {
      const c = await match[1](tk, ...args);
      if (typeof c === "function") {
        if (tk === routeToken) cleanup = c; else c();
      }
    } catch (e) {
      console.error(e);
      paint(tk, emptyState(t("error_title"), e.message || t("try_again")));
    }
    refreshBadges();
  }

  // ---------------------------------------------------------------- posts
  function mediaHtml(p, cls = "") {
    if (p.media_type === "video") {
      return `<video class="${cls}" src="${esc(p.media_url)}" controls playsinline preload="metadata"></video>`;
    }
    return `<img class="${cls}" src="${esc(p.media_url)}" alt="${esc(t("post_by", { u: p.author.username }))}" loading="lazy">`;
  }

  function postCard(p, { full = false } = {}) {
    const u = p.author;
    const own = p.user_id === me.id;
    return `
      <article class="post card" data-post="${esc(p.id)}">
        <header class="post-head">
          <a class="user-chip" href="#/u/${encodeURIComponent(u.username)}">${avatar(u, "sm")}<strong>${esc(u.username)}</strong></a>
          <span class="muted small">· ${timeAgo(p.created_at)}</span>
          ${p.is_reel ? '<span class="pill">Reel</span>' : ""}
          ${own ? `<button class="icon-btn push" data-act="delete" aria-label="${t("delete_post")}" title="${t("delete_post")}">${icon("trash")}</button>` : ""}
        </header>
        <div class="post-media" data-act="media">${mediaHtml(p)}<span class="burst">${icon("heart")}</span></div>
        <div class="post-actions">
          <button class="icon-btn like ${p.liked ? "on" : ""}" data-act="like" aria-label="${t("like")}" aria-pressed="${p.liked}">${icon("heart")}</button>
          <a class="icon-btn" href="#/p/${esc(p.id)}" aria-label="${t("comments")}">${icon("comment")}</a>
          <button class="icon-btn" data-act="share" aria-label="${t("copy_link")}">${icon("share")}</button>
        </div>
        <p class="likes" data-likes-text>${esc(t("likes_count", { n: p.like_count }))}</p>
        ${p.caption ? `<p class="caption" data-tr-scope><a href="#/u/${encodeURIComponent(u.username)}"><strong>${esc(u.username)}</strong></a> <span class="tr-text">${esc(p.caption)}</span>${trButton()}</p>` : ""}
        ${!full ? `<a class="muted small more-comments" data-comments href="#/p/${esc(p.id)}" ${p.comment_count ? "" : "hidden"}>${esc(t("view_comments", { n: p.comment_count }))}</a>
        <form class="quick-comment" data-act="comment"><input name="body" maxlength="500" placeholder="${t("add_comment")}" autocomplete="off" aria-label="${t("comment")}"><button class="link" type="submit">${t("publish")}</button></form>` : ""}
      </article>`;
  }

  function tile(p) {
    const media = p.media_type === "video"
      ? `<video src="${esc(p.media_url)}" muted playsinline preload="metadata"></video><span class="tile-badge">${icon("play")}</span>`
      : `<img src="${esc(p.media_url)}" alt="" loading="lazy">`;
    return `<a class="tile" href="#/p/${esc(p.id)}" aria-label="${t("view_post")}">${media}
      <span class="tile-hover">${icon("heart")} ${p.like_count} &nbsp; ${icon("comment")} ${p.comment_count}</span></a>`;
  }

  function bindPostActions(root, posts, { onDelete } = {}) {
    const byId = new Map(posts.map((p) => [p.id, p]));
    const card = (el) => el.closest("[data-post]");

    async function toggleLike(p, art, forceOn = false) {
      if (forceOn && p.liked) return;
      const next = !p.liked;
      p.liked = next;
      p.like_count += next ? 1 : -1;
      const btn = $("[data-act=like]", art);
      btn.classList.toggle("on", next);
      btn.setAttribute("aria-pressed", String(next));
      setLikes(art, p);
      try {
        await api.setLike(p.id, next);
      } catch (e) {
        p.liked = !next;
        p.like_count += next ? -1 : 1;
        btn.classList.toggle("on", !next);
        setLikes(art, p);
        toast(e.message, "error");
      }
    }

    root.addEventListener("click", async (e) => {
      const actEl = e.target.closest("[data-act]");
      if (!actEl || !root.contains(actEl)) return;
      const art = card(actEl);
      const p = art && byId.get(art.dataset.post);
      if (!p) return;
      const act = actEl.dataset.act;
      if (act === "like") toggleLike(p, art);
      if (act === "share") {
        const url = `${location.origin}${location.pathname}#/p/${p.id}`;
        try { await navigator.clipboard.writeText(url); toast(t("link_copied")); }
        catch { toast(url); }
      }
      if (act === "delete") {
        if (!confirm(t("delete_confirm"))) return;
        try {
          await api.deletePost(p.id);
          toast(t("post_deleted"));
          if (onDelete) onDelete(p); else art.remove();
        } catch (ex) { toast(ex.message, "error"); }
      }
    });

    root.addEventListener("dblclick", (e) => {
      const media = e.target.closest("[data-act=media]");
      if (!media) return;
      const art = card(media);
      const p = art && byId.get(art.dataset.post);
      if (!p) return;
      media.classList.remove("pop");
      void media.offsetWidth;
      media.classList.add("pop");
      toggleLike(p, art, true);
    });

    root.addEventListener("submit", async (e) => {
      const form = e.target.closest("[data-act=comment]");
      if (!form) return;
      e.preventDefault();
      const art = card(form);
      const p = art && byId.get(art.dataset.post);
      const input = form.elements.body;
      if (!p || !input.value.trim()) return;
      try {
        await api.addComment(p.id, input.value);
        input.value = "";
        p.comment_count++;
        const link = $("[data-comments]", art);
        if (link) { link.hidden = false; link.textContent = t("view_comments", { n: p.comment_count }); }
        toast(t("comment_posted"));
      } catch (ex) { toast(ex.message, "error"); }
    });
  }

  // ---------------------------------------------------------------- stories
  function getSeen() {
    try { return new Set(JSON.parse(localStorage.getItem("nexa-seen-stories") || "[]")); }
    catch { return new Set(); }
  }
  function markSeen(id) {
    const seen = getSeen();
    seen.add(id);
    localStorage.setItem("nexa-seen-stories", JSON.stringify([...seen].slice(-500)));
  }

  function storyBar(groups) {
    const seen = getSeen();
    const mine = groups.find((g) => g.user.id === me.id);
    const items = groups.map((g, i) => {
      const allSeen = g.stories.every((s) => seen.has(s.id));
      const label = g.user.id === me.id ? t("your_story") : g.user.username;
      return `<button class="story ${allSeen ? "seen" : ""}" data-story="${i}" aria-label="${esc(t("view_story", { u: g.user.username }))}">
        <span class="ring">${avatar(g.user, "story")}</span><span class="story-name">${esc(label)}</span></button>`;
    });
    if (!mine) {
      items.unshift(`<button class="story add" data-create="story" aria-label="${t("create_story")}">
        <span class="ring none">${avatar(me, "story")}<i class="add-dot">+</i></span><span class="story-name">${t("your_story")}</span></button>`);
    }
    return `<div class="stories card" role="list">${items.join("")}</div>`;
  }

  function refreshStoryRings() {
    const seen = getSeen();
    $$("[data-story]").forEach((b) => {
      const g = storyGroups[Number(b.dataset.story)];
      if (g) b.classList.toggle("seen", g.stories.every((s) => seen.has(s.id)));
    });
  }

  function openStories(groups, gi) {
    const dlg = $("#storyDialog");
    let si = 0;
    let timer = null;

    function stop() {
      clearTimeout(timer);
      const v = $("video", dlg);
      if (v) v.pause();
    }
    function close() {
      stop();
      if (dlg.open) dlg.close();
    }
    function next() { si++; show(); }
    function prev() {
      if (si > 0) si--;
      else if (gi > 0) { gi--; si = groups[gi].stories.length - 1; }
      show();
    }
    function show() {
      stop();
      const g = groups[gi];
      if (!g) return close();
      const st = g.stories[si];
      if (!st) { gi++; si = 0; return show(); }
      markSeen(st.id);
      const own = g.user.id === me.id;
      dlg.innerHTML = `
        <div class="story-frame">
          <div class="story-bars">${g.stories.map((_, i) => `<span class="${i < si ? "done" : ""}"><i class="${i === si ? "run" : ""}"></i></span>`).join("")}</div>
          <header class="story-head">
            <a class="user-chip" href="#/u/${encodeURIComponent(g.user.username)}" data-close>${avatar(g.user, "sm")}<strong>${esc(g.user.username)}</strong></a>
            <span class="small">${timeAgo(st.created_at)}</span>
            ${own ? `<button class="icon-btn push" type="button" data-add aria-label="${t("add_story")}">${icon("plus")}</button>` : ""}
            <button class="icon-btn ${own ? "" : "push"}" type="button" data-close aria-label="${t("close")}">${icon("close")}</button>
          </header>
          ${st.media_type === "video"
            ? `<video class="story-media" src="${esc(st.media_url)}" autoplay playsinline></video>`
            : `<img class="story-media" src="${esc(st.media_url)}" alt="${esc(t("story_by", { u: g.user.username }))}">`}
          <button class="story-nav prev" type="button" aria-label="${t("prev")}"></button>
          <button class="story-nav next" type="button" aria-label="${t("next")}"></button>
        </div>`;
      const bar = $(".run", dlg);
      if (st.media_type === "video") {
        const v = $("video", dlg);
        bar.style.animationDuration = "15s";
        v.onloadedmetadata = () => {
          if (isFinite(v.duration)) {
            bar.style.animation = "none";
            void bar.offsetWidth;
            bar.style.animation = "";
            bar.style.animationDuration = `${v.duration}s`;
          }
        };
        v.onended = next;
        v.onerror = () => { timer = setTimeout(next, 3000); };
      } else {
        bar.style.animationDuration = "5s";
        timer = setTimeout(next, 5000);
      }
      $(".prev", dlg).onclick = prev;
      $(".next", dlg).onclick = next;
      $$("[data-close]", dlg).forEach((b) => { b.onclick = close; });
      const add = $("[data-add]", dlg);
      if (add) add.onclick = () => { close(); openCreate("story"); };
    }

    dlg.onclose = () => { stop(); dlg.innerHTML = ""; refreshStoryRings(); };
    dlg.showModal();
    show();
  }

  // ---------------------------------------------------------------- views
  async function viewHome(tk) {
    const [groups, posts] = await Promise.all([api.stories(), api.feed()]);
    storyGroups = groups;
    const page = paint(tk, `
      ${storyBar(groups)}
      <div class="feed">
        ${posts.length ? posts.map((p) => postCard(p)).join("") : emptyState(
          t("feed_empty"),
          t("feed_empty_text"),
          `<div class="row center"><a class="btn primary" href="#/search">${t("find_people")}</a><button class="btn" data-create="post">${t("create_post")}</button></div>`)}
      </div>`, "narrow");
    if (!page) return;
    $$("[data-story]", page).forEach((b) => { b.onclick = () => openStories(storyGroups, Number(b.dataset.story)); });
    bindPostActions(page, posts);
  }

  function userRow(u, extra = "") {
    return `<a class="user-row" href="#/u/${encodeURIComponent(u.username)}">${avatar(u, "md")}
      <span class="user-meta"><strong>${esc(u.username)}</strong>${u.full_name ? `<span class="muted small">${esc(u.full_name)}</span>` : ""}</span>${extra}</a>`;
  }

  async function viewSearch(tk) {
    const explore = await api.explore();
    const page = paint(tk, `
      <label class="search-box">${icon("search")}<input id="q" type="search" placeholder="${t("search_ph")}" autocomplete="off" aria-label="${t("nav_search")}"></label>
      <div id="results"></div>`, "wide");
    if (!page) return;
    const results = $("#results", page);
    const showExplore = () => {
      results.innerHTML = `<h2 class="section-title">${t("explore")}</h2>` +
        (explore.length ? `<div class="grid">${explore.map(tile).join("")}</div>` : emptyState(t("no_posts_yet"), t("be_first")));
    };
    showExplore();
    let timer = null;
    let n = 0;
    const input = $("#q", page);
    input.addEventListener("input", () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (!q) { n++; showExplore(); return; }
      timer = setTimeout(async () => {
        const my = ++n;
        try {
          const [people, posts] = await Promise.all([api.searchProfiles(q), api.searchPosts(q)]);
          if (my !== n) return;
          results.innerHTML = `
            <h2 class="section-title">${t("people")}</h2>
            ${people.length ? `<div class="card list">${people.map((u) => userRow(u)).join("")}</div>` : `<p class="muted">${t("no_people")}</p>`}
            <h2 class="section-title">${t("posts")}</h2>
            ${posts.length ? `<div class="grid">${posts.map(tile).join("")}</div>` : `<p class="muted">${t("no_matching_posts")}</p>`}`;
        } catch (e) { toast(e.message, "error"); }
      }, 250);
    });
    input.focus();
  }

  async function viewReels(tk) {
    const reels = await api.reels();
    if (!reels.length) {
      paint(tk, emptyState(t("no_reels"), t("no_reels_text"),
        `<button class="btn primary" data-create="reel">${t("upload_reel")}</button>`), "narrow");
      return;
    }
    const page = paint(tk, `<div class="reels">${reels.map((r) => `
      <article class="reel" data-post="${esc(r.id)}">
        <video src="${esc(r.media_url)}" loop playsinline muted preload="metadata"></video>
        <button class="reel-sound icon-btn" type="button" data-sound aria-label="${t("sound_on")}">${icon("mute")}</button>
        <div class="reel-side">
          <button class="icon-btn like ${r.liked ? "on" : ""}" data-act="like" aria-label="${t("like")}">${icon("heart")}<span data-likes>${r.like_count}</span></button>
          <a class="icon-btn" href="#/p/${esc(r.id)}" aria-label="${t("comments")}">${icon("comment")}<span>${r.comment_count}</span></a>
          <button class="icon-btn" data-act="share" aria-label="${t("copy_link")}">${icon("share")}</button>
        </div>
        <div class="reel-info">
          <a class="user-chip" href="#/u/${encodeURIComponent(r.author.username)}">${avatar(r.author, "sm")}<strong>${esc(r.author.username)}</strong></a>
          ${r.caption ? `<p data-tr-scope><span class="tr-text">${esc(r.caption)}</span>${trButton()}</p>` : ""}
        </div>
      </article>`).join("")}</div>`, "reels-page");
    if (!page) return;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        const v = $("video", en.target);
        if (en.isIntersecting) v.play().catch(() => {});
        else v.pause();
      });
    }, { threshold: 0.6 });
    $$(".reel", page).forEach((r) => io.observe(r));
    page.addEventListener("click", (e) => {
      const snd = e.target.closest("[data-sound]");
      if (snd) {
        const v = $("video", snd.closest(".reel"));
        v.muted = !v.muted;
        snd.innerHTML = icon(v.muted ? "mute" : "sound");
        snd.setAttribute("aria-label", v.muted ? t("sound_on") : t("sound_off"));
        return;
      }
      if (e.target.tagName === "VIDEO") { const v = e.target; if (v.paused) v.play().catch(() => {}); else v.pause(); }
    });
    bindPostActions(page, reels);
    return () => { io.disconnect(); $$("video", page).forEach((v) => v.pause()); };
  }

  async function viewPost(tk, id) {
    const p = await api.getPost(id);
    if (!p) { paint(tk, emptyState(t("post_unavailable"), t("maybe_deleted")), "narrow"); return; }
    const comments = await api.comments(id);
    const commentRow = (c) => `<div class="comment">${avatar(c.author, "sm")}<p data-tr-scope><a href="#/u/${encodeURIComponent(c.author.username)}"><strong>${esc(c.author.username)}</strong></a> <span class="tr-text">${esc(c.body)}</span><br><span class="muted small">${timeAgo(c.created_at)}</span>${trButton()}</p></div>`;
    const page = paint(tk, `
      <div class="post-detail">
        ${postCard(p, { full: true })}
        <section class="card comments">
          <h2>${t("comments")}</h2>
          <div id="clist">${comments.length ? comments.map(commentRow).join("") : `<p class="muted" id="noc">${t("first_comment")}</p>`}</div>
          <form id="cform" class="comment-form"><input name="body" maxlength="500" placeholder="${t("add_comment")}" required autocomplete="off" aria-label="${t("comment")}"><button class="btn primary small" type="submit">${t("publish")}</button></form>
        </section>
      </div>`, "narrow");
    if (!page) return;
    bindPostActions(page, [p], { onDelete: () => go(`#/u/${encodeURIComponent(me.username)}`) });
    const form = $("#cform", page);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const input = form.elements.body;
      if (!input.value.trim()) return;
      try {
        const c = await api.addComment(p.id, input.value);
        $("#noc", page)?.remove();
        $("#clist", page).insertAdjacentHTML("beforeend", commentRow(c));
        input.value = "";
      } catch (ex) { toast(ex.message, "error"); }
    };
  }

  function songCard(p) {
    if (!p.song_title && !p.song_url) return "";
    const url = p.song_url || "";
    const isAudio = /^data:audio|\.(mp3|m4a|aac|ogg|oga|wav|flac)(\?|#|$)/i.test(url);
    const link = !isAudio && /^https?:\/\//i.test(url) ? url : "";
    return `
      <div class="song">
        <div class="song-art">${icon("music")}</div>
        <div class="song-meta">
          <strong>${esc(p.song_title || t("my_song"))}</strong>
          ${p.song_artist ? `<span class="muted small">${esc(p.song_artist)}</span>` : ""}
          ${isAudio ? `<audio controls preload="none" src="${esc(url)}"></audio>` : ""}
        </div>
        ${link ? `<a class="btn small" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${t("listen")}</a>` : ""}
      </div>`;
  }

  async function openUserList(title, loader) {
    const dlg = $("#listDialog");
    dlg.innerHTML = `<div class="dlg-head"><h2>${esc(title)}</h2><button class="icon-btn" type="button" data-close aria-label="${t("close")}">${icon("close")}</button></div><div class="dlg-body"><div class="loading"><span></span><span></span><span></span></div></div>`;
    $("[data-close]", dlg).onclick = () => dlg.close();
    dlg.onclick = (e) => { if (e.target === dlg || e.target.closest("a")) dlg.close(); };
    dlg.showModal();
    try {
      const users = await loader();
      $(".dlg-body", dlg).innerHTML = users.length ? `<div class="list">${users.map((u) => userRow(u)).join("")}</div>` : `<p class="muted center">${t("nobody_here")}</p>`;
    } catch (e) { $(".dlg-body", dlg).innerHTML = `<p class="form-error">${esc(e.message)}</p>`; }
  }

  async function viewProfile(tk, username) {
    const p = await api.getProfileByUsername(username);
    if (!p) { paint(tk, emptyState(t("account_missing"), t("bad_link")), "narrow"); return; }
    const mine = p.id === me.id;
    const [stats, posts, following] = await Promise.all([
      api.stats(p.id), api.userPosts(p.id), mine ? Promise.resolve(false) : api.isFollowing(p.id),
    ]);
    let isFollowing = following;
    let tab = "posts";
    const page = paint(tk, `
      <section class="profile-head">
        <div class="profile-av">${avatar(p, "xl")}</div>
        <div class="profile-info">
          <div class="profile-row">
            <h1>${esc(p.username)}</h1>
            <div class="row">
              ${mine
                ? `<a class="btn" href="#/edit">${t("edit_profile")}</a><button class="btn ghost" type="button" data-logout>${icon("logout")}<span>${t("logout")}</span></button>`
                : `<button class="btn ${isFollowing ? "" : "primary"}" type="button" data-follow>${isFollowing ? t("following_btn") : t("follow")}</button><a class="btn" href="#/messages/${encodeURIComponent(p.id)}">${t("message")}</a>`}
            </div>
          </div>
          <div class="stats">
            <span>${statHtml("posts_count", stats.posts)}</span>
            <button class="link" type="button" data-list="followers" data-followers="${stats.followers}">${statHtml("followers_count", stats.followers)}</button>
            <button class="link" type="button" data-list="following">${statHtml("following_count", stats.following)}</button>
          </div>
          ${p.full_name ? `<p class="full-name">${esc(p.full_name)}</p>` : ""}
          ${p.bio ? `<p class="bio" data-tr-scope><span class="tr-text">${esc(p.bio)}</span>${trButton()}</p>` : ""}
          ${songCard(p)}
        </div>
      </section>
      <div class="tabs" role="tablist">
        <button class="tab on" type="button" data-tab="posts" role="tab">${icon("grid")}<span>${t("posts")}</span></button>
        <button class="tab" type="button" data-tab="reels" role="tab">${icon("reels")}<span>${t("reels")}</span></button>
      </div>
      <div class="grid" id="grid"></div>`, "wide");
    if (!page) return;
    const grid = $("#grid", page);
    const draw = () => {
      const list = tab === "reels" ? posts.filter((x) => x.media_type === "video") : posts;
      grid.innerHTML = list.length ? list.map(tile).join("")
        : `<p class="empty-inline muted">${tab === "reels" ? t("no_reels_short") : t("no_posts_short")}</p>`;
    };
    draw();
    $$("[data-tab]", page).forEach((b) => {
      b.onclick = () => {
        tab = b.dataset.tab;
        $$("[data-tab]", page).forEach((x) => x.classList.toggle("on", x === b));
        draw();
      };
    });
    $$("[data-list]", page).forEach((b) => {
      b.onclick = () => openUserList(b.dataset.list === "followers" ? t("followers") : t("following"), () => api.listFollows(p.id, b.dataset.list));
    });
    const logoutBtn = $("[data-logout]", page);
    if (logoutBtn) logoutBtn.onclick = logout;
    const followBtn = $("[data-follow]", page);
    if (followBtn) {
      followBtn.onclick = async () => {
        followBtn.disabled = true;
        const counter = $("[data-list=followers]", page);
        try {
          if (isFollowing) await api.unfollow(p.id); else await api.follow(p.id);
          isFollowing = !isFollowing;
          const n = Number(counter.dataset.followers) + (isFollowing ? 1 : -1);
          counter.dataset.followers = n;
          counter.innerHTML = statHtml("followers_count", n);
          followBtn.textContent = isFollowing ? t("following_btn") : t("follow");
          followBtn.classList.toggle("primary", !isFollowing);
        } catch (e) { toast(e.message, "error"); }
        followBtn.disabled = false;
      };
    }
  }

  async function viewEdit(tk) {
    const p = me;
    const hasUploadedAudio = p.song_url && !/^https?:\/\//i.test(p.song_url) || /\/storage\/v1\/object\/public\/media\//.test(p.song_url || "");
    const linkValue = hasUploadedAudio ? "" : p.song_url;
    const page = paint(tk, `
      <section class="card form-card">
        <h1>${t("edit_profile")}</h1>
        <form id="editForm" class="stack">
          <div class="avatar-edit">
            <span id="avPreview">${avatar(p, "lg")}</span>
            <label class="btn small">${t("change_photo")}<input type="file" name="avatar" accept="image/*" hidden></label>
          </div>
          <label class="field"><span>${t("username")}</span><input name="username" value="${esc(p.username)}" required minlength="3" maxlength="24" autocomplete="username"></label>
          <label class="field"><span>${t("full_name")}</span><input name="full_name" value="${esc(p.full_name)}" maxlength="60" autocomplete="name"></label>
          <label class="field"><span>${t("bio")}</span><textarea name="bio" maxlength="300" rows="3">${esc(p.bio)}</textarea></label>
          <fieldset class="fieldset">
            <legend>${icon("music")} ${t("profile_music")}</legend>
            <label class="field"><span>${t("song")}</span><input name="song_title" value="${esc(p.song_title)}" maxlength="100"></label>
            <label class="field"><span>${t("artist")}</span><input name="song_artist" value="${esc(p.song_artist)}" maxlength="100"></label>
            <label class="field"><span>${t("song_link")}</span><input name="song_url" type="url" value="${esc(linkValue)}" placeholder="https://"></label>
            <label class="field"><span>${t("song_upload")}</span><input type="file" name="song_file" accept="audio/*"></label>
            ${hasUploadedAudio ? `<label class="check"><input type="checkbox" name="keep_audio" checked> ${t("keep_audio")}</label>` : ""}
          </fieldset>
          <p class="form-error" role="alert"></p>
          <div class="field"><span>${t("language")}</span>${langPicker()}</div>
          <div class="row"><button class="btn primary" type="submit">${t("save")}</button><a class="btn ghost" href="#/u/${encodeURIComponent(p.username)}">${t("cancel")}</a></div>
        </form>
      </section>`, "narrow");
    if (!page) return;
    const form = $("#editForm", page);
    bindLangPicker(page, () => { renderShell(); route(); });
    form.elements.avatar.onchange = () => {
      const f = form.elements.avatar.files[0];
      if (f) $("#avPreview", page).innerHTML = `<img class="av av-lg" src="${URL.createObjectURL(f)}" alt="">`;
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const err = $(".form-error", form);
      const btn = $("button[type=submit]", form);
      err.textContent = "";
      const f = form.elements;
      const link = f.song_url.value.trim();
      if (link && !/^https?:\/\//i.test(link)) { err.textContent = t("music_link_https"); return; }
      const keep = f.keep_audio && f.keep_audio.checked;
      const patch = {
        username: f.username.value,
        full_name: f.full_name.value.trim(),
        bio: f.bio.value.trim(),
        song_title: f.song_title.value.trim(),
        song_artist: f.song_artist.value.trim(),
        song_url: link || (keep ? p.song_url : ""),
      };
      btn.disabled = true;
      btn.textContent = t("saving");
      try {
        me = await api.updateProfile(patch, { avatarFile: f.avatar.files[0], songFile: f.song_file.files[0] });
        renderShell();
        toast(t("profile_updated"));
        go(`#/u/${encodeURIComponent(me.username)}`);
      } catch (ex) {
        err.textContent = ex.message;
        btn.disabled = false;
        btn.textContent = t("save");
      }
    };
  }

  async function viewNotifications(tk) {
    const list = await api.notifications();
    const text = { follow: t("n_follow"), like: t("n_like"), comment: t("n_comment") };
    const page = paint(tk, `
      <h1 class="page-title">${t("nav_notifications")}</h1>
      ${list.length ? `<div class="card list">${list.map((n) => {
        const href = n.post_id ? `#/p/${esc(n.post_id)}` : `#/u/${encodeURIComponent(n.actor.username)}`;
        return `<a class="notif ${n.read ? "" : "unread"}" href="${href}">${avatar(n.actor, "md")}
          <span><strong>${esc(n.actor.username)}</strong> ${text[n.type] || ""} <span class="muted small">${timeAgo(n.created_at)}</span></span>
          ${n.read ? "" : '<i class="dot"></i>'}</a>`;
      }).join("")}</div>` : emptyState(t("no_notifications"), t("no_notifications_text"))}`, "narrow");
    if (!page) return;
    if (list.some((n) => !n.read)) {
      api.markNotificationsRead().then(refreshBadges).catch(() => {});
    }
  }

  async function viewInbox(tk, otherId) {
    const convs = await api.conversations();
    let other = null;
    let msgs = [];
    if (otherId) {
      if (otherId === me.id) { go("#/messages"); return; }
      other = await api.getProfile(otherId);
      if (other) {
        msgs = await api.messages(otherId);
        api.markRead(otherId).then(refreshBadges).catch(() => {});
      }
    }
    const msgHtml = (m) => {
      const mine = m.sender_id === me.id;
      return `<div data-mid="${esc(m.id)}" class="msg ${mine ? "out" : "in"}" data-tr-scope><span class="tr-text">${esc(m.body)}</span><time>${timeAgo(m.created_at)}${mine ? "" : ` · ${trButton()}`}</time></div>`;
    };
    const convHtml = (c) => `
      <a class="conv ${other && c.other.id === other.id ? "active" : ""}" href="#/messages/${encodeURIComponent(c.other.id)}">
        ${avatar(c.other, "md")}
        <span class="user-meta"><strong>${esc(c.other.username)}</strong>
          <span class="muted small">${c.last.sender_id === me.id ? `${t("you")}: ` : ""}${esc(trunc(c.last.body, 38))} · ${timeAgo(c.last.created_at)}</span></span>
        ${c.unread && !(other && c.other.id === other.id) ? '<i class="dot"></i>' : ""}
      </a>`;
    const page = paint(tk, `
      <div class="inbox card ${other ? "has-chat" : ""}">
        <section class="conv-pane">
          <h1 class="pane-title">${t("nav_messages")}</h1>
          <label class="search-box small">${icon("search")}<input id="newChat" type="search" placeholder="${t("who_to_write")}" autocomplete="off" aria-label="${t("search_person")}"></label>
          <div id="newChatResults" class="list"></div>
          <div class="list" id="convList">${convs.length ? convs.map(convHtml).join("") : `<p class="muted pad">${t("no_conversations")}</p>`}</div>
        </section>
        <section class="chat-pane">
          ${other ? `
            <header class="chat-head">
              <a class="icon-btn back" href="#/messages" aria-label="${t("back")}">${icon("back")}</a>
              <a class="user-chip" href="#/u/${encodeURIComponent(other.username)}">${avatar(other, "sm")}<strong>${esc(other.username)}</strong></a>
            </header>
            <div class="chat-log" id="chatLog">${msgs.length ? msgs.map(msgHtml).join("") : `<p class="muted center pad" id="noMsgs">${esc(t("first_message", { u: other.username }))}</p>`}</div>
            <form class="chat-form" id="chatForm"><input name="body" maxlength="2000" placeholder="${t("write_message_ph")}" autocomplete="off" aria-label="${t("message")}"><button class="btn primary small" type="submit">${t("send")}</button></form>`
            : otherId
              ? emptyState(t("account_missing"))
              : `<div class="chat-empty">${icon("send", "big")}<h2>${t("your_messages")}</h2><p class="muted">${t("your_messages_text")}</p></div>`}
        </section>
      </div>`, "wide inbox-page");
    if (!page) return;

    // Buscar nueva conversación
    const search = $("#newChat", page);
    const results = $("#newChatResults", page);
    let timer = null;
    search.addEventListener("input", () => {
      clearTimeout(timer);
      const q = search.value.trim();
      if (!q) { results.innerHTML = ""; return; }
      timer = setTimeout(async () => {
        const people = (await api.searchProfiles(q)).filter((u) => u.id !== me.id);
        results.innerHTML = people.length
          ? people.map((u) => `<a class="user-row" href="#/messages/${encodeURIComponent(u.id)}">${avatar(u, "md")}<span class="user-meta"><strong>${esc(u.username)}</strong>${u.full_name ? `<span class="muted small">${esc(u.full_name)}</span>` : ""}</span></a>`).join("")
          : `<p class="muted pad">${t("no_results")}</p>`;
      }, 250);
    });

    const refreshConvs = async () => {
      try {
        const list = await api.conversations();
        const box = $("#convList", page);
        if (box && list.length) box.innerHTML = list.map(convHtml).join("");
      } catch (e) { /* se actualiza en la próxima visita */ }
    };

    const log = $("#chatLog", page);
    const scrollDown = () => { if (log) log.scrollTop = log.scrollHeight; };
    scrollDown();
    const append = (m) => {
      if (!log || $(`[data-mid="${CSS.escape(m.id)}"]`, log)) return;
      $("#noMsgs", page)?.remove();
      log.insertAdjacentHTML("beforeend", msgHtml(m));
      scrollDown();
    };

    const form = $("#chatForm", page);
    if (form) {
      form.elements.body.focus();
      form.onsubmit = async (e) => {
        e.preventDefault();
        const input = form.elements.body;
        const body = input.value.trim();
        if (!body) return;
        input.value = "";
        try { append(await api.sendMessage(other.id, body)); refreshConvs(); }
        catch (ex) { input.value = body; toast(ex.message, "error"); }
      };
    }

    const unsub = api.subscribeMessages((m) => {
      if (other && m.sender_id === other.id) {
        append(m);
        api.markRead(other.id).then(refreshConvs).catch(() => {});
      } else {
        toast(t("new_message"));
        refreshBadges();
        refreshConvs();
      }
    });
    return unsub;
  }

  // ---------------------------------------------------------------- crear
  function openCreate(kind = "post") {
    const dlg = $("#createDialog");
    dlg.innerHTML = `
      <form class="create-form" id="createForm">
        <div class="dlg-head"><h2>${t("create")}</h2><button type="button" class="icon-btn" data-close aria-label="${t("close")}">${icon("close")}</button></div>
        <div class="dlg-body stack">
          <div class="seg" role="radiogroup" aria-label="${t("content_type")}">
            ${["post", "reel", "story"].map((k) =>
              `<label><input type="radio" name="kind" value="${k}" ${k === kind ? "checked" : ""}><span>${t("kind_" + k)}</span></label>`).join("")}
          </div>
          <label class="drop">
            <input type="file" name="file" accept="image/*,video/*" hidden>
            <span class="drop-inner" id="dropInner">${icon("plus", "big")}<strong>${t("choose_media")}</strong><span class="muted small" id="dropHint"></span></span>
          </label>
          <label class="field" id="captionField"><span>${t("caption")}</span><textarea name="caption" maxlength="2200" rows="3" placeholder="${t("caption_ph")}"></textarea></label>
          <p class="form-error" role="alert"></p>
          <button class="btn primary block" type="submit">${t("share")}</button>
        </div>
      </form>`;
    const form = $("#createForm", dlg);
    const fileInput = form.elements.file;
    const hints = {
      post: t("hint_post"),
      reel: t("hint_reel"),
      story: t("hint_story"),
    };
    const sync = () => {
      const k = form.elements.kind.value;
      fileInput.accept = k === "reel" ? "video/*" : "image/*,video/*";
      $("#captionField", form).hidden = k === "story";
      $("#dropHint", form).textContent = hints[k];
    };
    sync();
    $$("input[name=kind]", form).forEach((r) => { r.onchange = sync; });
    let previewUrl = null;
    fileInput.onchange = () => {
      const f = fileInput.files[0];
      if (!f) return;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(f);
      $("#dropInner", form).innerHTML = f.type.startsWith("video/")
        ? `<video src="${previewUrl}" muted autoplay loop playsinline></video>`
        : `<img src="${previewUrl}" alt="${t("preview")}">`;
    };
    $("[data-close]", dlg).onclick = () => dlg.close();
    dlg.onclose = () => { if (previewUrl) URL.revokeObjectURL(previewUrl); $$("video", dlg).forEach((v) => v.pause()); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const err = $(".form-error", form);
      const btn = $("button[type=submit]", form);
      const k = form.elements.kind.value;
      const file = fileInput.files[0];
      err.textContent = "";
      if (!file) { err.textContent = t("e_choose_media"); return; }
      btn.disabled = true;
      btn.textContent = t("uploading");
      try {
        if (k === "story") {
          await api.createStory(file);
          toast(t("story_posted"));
        } else {
          await api.createPost({ file, caption: form.elements.caption.value.trim(), isReel: k === "reel" });
          toast(k === "reel" ? t("reel_posted") : t("post_shared"));
        }
        dlg.close();
        go(k === "reel" ? "#/reels" : "#/");
      } catch (ex) {
        err.textContent = ex.message || t("upload_failed");
        btn.disabled = false;
        btn.textContent = t("share");
      }
    };
    dlg.showModal();
  }

  // Botones "Crear" en cualquier lugar
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-create]");
    if (b && me) { e.preventDefault(); openCreate(b.dataset.create); }
  });
  // Traducción de publicaciones, comentarios, biografías y mensajes
  document.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-tr]");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const scope = btn.closest("[data-tr-scope]");
    const span = scope && $(".tr-text", scope);
    if (!span || btn.disabled) return;
    if (span.dataset.original != null) {
      span.textContent = span.dataset.original;
      delete span.dataset.original;
      btn.textContent = t("see_translation");
      $(".tr-note", scope)?.remove();
      return;
    }
    btn.disabled = true;
    btn.textContent = t("translating");
    try {
      const original = span.textContent;
      const r = await I18N.translate(original);
      if (!r.text || r.source === I18N.lang || r.text.trim() === original.trim()) {
        btn.textContent = t("see_translation");
        toast(t("same_language"));
        return;
      }
      span.dataset.original = original;
      span.textContent = r.text;
      btn.textContent = t("see_original");
      if (r.source) {
        const note = document.createElement("span");
        note.className = "tr-note muted small";
        note.textContent = " · " + t("translated_from", { l: I18N.languageName(r.source) });
        btn.after(note);
      }
    } catch (err) {
      console.error(err);
      btn.textContent = t("see_translation");
      toast(t("translate_failed"));
    } finally {
      btn.disabled = false;
    }
  });

  // Cerrar diálogos al tocar fuera
  $$("dialog.dialog").forEach((d) => d.addEventListener("click", (e) => { if (e.target === d) d.close(); }));

  // ---------------------------------------------------------------- inicio
  async function boot() {
    try {
      api = await window.NexaApi.create();
    } catch (e) {
      $("#auth").innerHTML = `<div class="auth-card">${emptyState(t("boot_error"), e.message)}</div>`;
      return;
    }
    try {
      const u = await api.session();
      if (u) await enter(); else showAuth("login");
    } catch (e) {
      console.error(e);
      showAuth("login");
      $(".form-error", $("#auth")).textContent = e.message;
    }
  }

  boot();
})();
