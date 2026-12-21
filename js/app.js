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
    mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/>',
    grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    logout: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10"/>',
    mute: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="m17 9 4 6M21 9l-4 6"/>',
    phone: '<path d="M6.6 3.6 9 4.3a1.5 1.5 0 0 1 1 1.7l-.4 2a1.5 1.5 0 0 0 .4 1.3l3.7 3.7a1.5 1.5 0 0 0 1.3.4l2-.4a1.5 1.5 0 0 1 1.7 1l.7 2.4a1.5 1.5 0 0 1-1 1.9c-3.3 1-8.8-1.2-11.9-4.3S3.7 7.9 4.7 4.6a1.5 1.5 0 0 1 1.9-1z"/>',
    broadcast: '<circle cx="12" cy="12" r="2.4"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2"/>',
    sound: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 8.5a5 5 0 0 1 0 7M19.5 6a8.5 8.5 0 0 1 0 12"/>',
    star: '<path d="m12 3.2 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
    users: '<circle cx="9" cy="8" r="3.3"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5.4a3.3 3.3 0 0 1 0 6.4M18.5 20a6 6 0 0 0-2.4-4.7"/>',
    text: '<path d="M4 6h16M12 6v13M8.5 19h7"/>',
    sticker: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.6 4.6 0 0 0 7 0"/><circle cx="9" cy="9.6" r=".9"/><circle cx="15" cy="9.6" r=".9"/>',
    pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    rotate: '<path d="M20 11a8 8 0 1 0-2.4 5.7"/><path d="M20 4v7h-7"/>',
    undo: '<path d="M9 7 4 12l5 5"/><path d="M4 12h9a6 6 0 0 1 6 6"/>',
    redo: '<path d="m15 7 5 5-5 5"/><path d="M20 12h-9a6 6 0 0 0-6 6"/>',
    eye: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/>',
    check: '<path d="m4 12 5 5 11-11"/>',
    camera: '<path d="M3 8h3l2-3h8l2 3h3v12H3z"/><circle cx="12" cy="13" r="3.5"/>',
    archive: '<path d="M3 7h6l2 2h10v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    clip: '<path d="M20 11.5 12 19.5a4.6 4.6 0 0 1-6.5-6.5l8-8a3.2 3.2 0 0 1 4.5 4.5l-8 8a1.8 1.8 0 0 1-2.5-2.5l7-7"/>',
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
    { key: "channels", href: "#/channels", label: "nav_channels", icon: "broadcast" },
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
    // Llamadas directas entrantes: se atienden desde cualquier pantalla.
    if (window.NexaDirectCall && !window.__nexaDirectListen) {
      window.NexaDirectCall.listen({ api, me, t, toast, onEnd: refreshBadges });
    }
    // Avisos en vivo: el icono de Notificaciones se actualiza solo.
    if (!notifUnsub) {
      notifUnsub = api.subscribeNotifications(() => {
        refreshBadges();
        if (location.hash === "#/notifications") route();
      });
    }
  }

  function setActive(hash) {
    let key = "home";
    if (hash.startsWith("#/search")) key = "search";
    else if (hash.startsWith("#/reels")) key = "reels";
    else if (hash.startsWith("#/channels")) key = "channels";
    else if (hash.startsWith("#/messages")) key = "messages";
    else if (hash.startsWith("#/notifications")) key = "notifications";
    else if (hash === `#/u/${encodeURIComponent(me.username)}` || hash === "#/edit") key = "profile";
    else if (hash.startsWith("#/u/") || hash.startsWith("#/p/")) key = "";
    $$(".nav-item[data-key]").forEach((a) => a.classList.toggle("active", a.dataset.key === key));
  }

  let notifUnsub = null;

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
    if (window.__nexaCall) { try { window.__nexaCall.close(); } catch (e) { /* ya cerrada */ } }
    if (window.__nexaDirect) { try { window.__nexaDirect.close(); } catch (e) { /* ya cerrada */ } }
    if (window.__nexaDirectListen) { try { window.__nexaDirectListen.close(); } catch (e) { /* ya cerrado */ } }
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
    [/^#\/messages\/g\/([^/]+)$/, (tk, id) => viewInbox(tk, null, id)],
    [/^#\/messages\/([^/]+)$/, viewInbox],
    [/^#\/notifications$/, viewNotifications],
    [/^#\/channels$/, (tk) => viewChannels(tk, null)],
    [/^#\/channels\/([^/]+)$/, viewChannels],
    [/^#\/u\/([^/]+)$/, viewProfile],
    [/^#\/p\/([^/]+)$/, viewPost],
    [/^#\/edit$/, viewEdit],
    [/^#\/close-friends$/, viewCloseFriends],
    [/^#\/archive$/, viewArchive],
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
  const REACTIONS = ["❤️", "🔥", "😂", "😮", "😢", "👏"];
  const EMOJIS = ["😀", "😍", "🔥", "💜", "✨", "🌙", "🎉", "🙌", "💯", "🥳", "🌈", "☀️", "🦋", "🍕", "🎧", "⚡", "💫", "🫶"];
  const CHAT_EMOJIS = ["😀", "😂", "🥹", "😍", "😘", "😎", "😭", "😮", "🤔", "🥳", "🔥", "❤️", "🫶", "💯", "👏", "🎉", "✨", "👍", "👎", "🙏", "🙌", "💜", "💙", "💚", "🌈", "🎧", "🐱", "🐶", "🍕", "☕"];
  const TEXT_COLORS = ["#ffffff", "#0a0c14", "#8b7cff", "#4b8fff", "#54d69b", "#ffd166", "#ff4d6d", "#34d1e0"];
  const AUD_KEY = { public: "aud_public", followers: "aud_followers", close_friends: "aud_close_friends", custom: "aud_custom" };

  function getSeen() {
    try { return new Set(JSON.parse(localStorage.getItem("nexa-seen-stories") || "[]")); }
    catch { return new Set(); }
  }
  function markSeen(id) {
    const seen = getSeen();
    seen.add(id);
    localStorage.setItem("nexa-seen-stories", JSON.stringify([...seen].slice(-500)));
  }

  const storySrc = (s) => (s && (s.src || s.media_url)) || "";
  const isCf = (s) => !!s && s.audience === "close_friends";
  const groupHasCf = (g) => (g.stories || []).some(isCf);

  function audBadge(a) {
    if (!a || a === "public" || a === "followers") return "";
    return `<span class="aud-badge ${a === "close_friends" ? "cf" : ""}">${icon(a === "close_friends" ? "star" : "users")}${esc(t(AUD_KEY[a]))}</span>`;
  }

  // Capas del editor: texto, emoji o imágenes (dibujos, stickers).
  function overlayHtml(list) {
    if (!Array.isArray(list) || !list.length) return "";
    return list.map((o, i) => {
      const z = Number(o.z) || i + 1;
      const tr = `translate(-50%,-50%) rotate(${Number(o.rot) || 0}deg) scale(${Number(o.scale) || 1})`;
      const pos = `left:${Number(o.x) || 50}%;top:${Number(o.y) || 50}%;z-index:${z};transform:${tr};`;
      if (o.type === "image") {
        return `<img class="ov ov-img" alt="" src="${esc(o.src)}" style="${pos}width:${Number(o.w) || 100}%">`;
      }
      const size = Number(o.size) || 110;
      return `<span class="ov ov-text" style="${pos}width:max-content;max-width:92cqw;color:${esc(o.color || "#fff")};font-size:${(size / 19.2).toFixed(2)}cqh;text-shadow:0 2px 14px rgba(0,0,0,.5)">${esc(o.text)}</span>`;
    }).join("");
  }

  function musicProviderLabel(m) {
    if (!m) return "";
    if (m.provider === "spotify") return "Spotify";
    if (m.provider === "youtube") return "YouTube";
    return m.license || "";
  }

  function musicChipInner(m) {
    const prov = musicProviderLabel(m);
    return `${icon("music")}<span class="mc-meta"><strong>${esc(m.title || prov)}</strong><span>${esc(m.artist || "")}${prov ? ` · ${esc(prov)}` : ""}</span></span>`;
  }

  function musicChip(m) {
    if (!m) return "";
    return `<div class="music-chip">${musicChipInner(m)}</div>`;
  }

  // Spotify y YouTube se reproducen con su reproductor oficial incrustado:
  // no se descarga ni se extrae el audio.
  function musicEmbedUrl(m) {
    if (!m || !m.provider_track_id) return "";
    const id = encodeURIComponent(m.provider_track_id);
    if (m.provider === "spotify") {
      const kind = ["track", "album", "playlist", "episode", "artist", "show"].includes(m.provider_type)
        ? m.provider_type : "track";
      return `https://open.spotify.com/embed/${kind}/${id}?utm_source=generator&theme=0`;
    }
    if (m.provider === "youtube") {
      return `https://www.youtube.com/embed/${id}?autoplay=1&playsinline=1&rel=0&loop=1&playlist=${id}`;
    }
    return "";
  }

  // Enlace público de la canción, para abrirla cuando no hay vista previa.
  function musicOpenUrl(m) {
    if (!m || !m.provider_track_id) return "";
    if (m.provider === "spotify") {
      const kind = ["track", "album", "playlist", "episode", "artist", "show"].includes(m.provider_type)
        ? m.provider_type : "track";
      return `https://open.spotify.com/${kind}/${encodeURIComponent(m.provider_track_id)}`;
    }
    if (m.provider === "youtube") return `https://youtu.be/${encodeURIComponent(m.provider_track_id)}`;
    return "";
  }

  function musicPreviewUrl(m) {
    if (!m || typeof m.preview_url !== "string") return "";
    try {
      const url = new URL(m.preview_url, window.location.href);
      return ["http:", "https:"].includes(url.protocol) ? url.href : "";
    } catch (_e) {
      return "";
    }
  }

  function musicLinkTrack(provider, provider_type, provider_track_id) {
    return {
      provider, provider_type, provider_track_id,
      title: "", artist: "", artwork_url: "", preview_url: "",
      license: provider === "spotify" ? "Spotify" : "YouTube",
      start_seconds: 0, duration_seconds: null, territories: [], lyrics: null,
    };
  }

  function parseMusicLink(raw) {
    const value = String(raw || "").trim();
    if (!value) return null;
    // Las URIs spotify:track:ID no son URLs, así que se miran antes.
    const uri = value.match(/^spotify:(track|album|playlist|episode|artist|show):([A-Za-z0-9]+)$/i);
    if (uri) return musicLinkTrack("spotify", uri[1].toLowerCase(), uri[2]);
    let u;
    try {
      u = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    } catch (e) { return null; }
    const host = u.hostname.replace(/^www\./, "").toLowerCase();

    if (host === "open.spotify.com") {
      const m = u.pathname.match(/\/(track|album|playlist|episode|artist|show)\/([A-Za-z0-9]+)/);
      if (m) return musicLinkTrack("spotify", m[1], m[2]);
      return null;
    }
    if (host === "youtu.be") {
      const id = u.pathname.split("/").filter(Boolean)[0];
      return id ? musicLinkTrack("youtube", "video", id) : null;
    }
    // 613Tube es un frontal de YouTube: el identificador del video es el mismo,
    // así que la música se reproduce con el reproductor oficial incrustado.
    if (host === "youtube.com" || host === "music.youtube.com" || host === "m.youtube.com" || host === "613tube.com") {
      const v = u.searchParams.get("v");
      if (v) return musicLinkTrack("youtube", "video", v);
      const m = u.pathname.match(/\/(shorts|embed|live)\/([A-Za-z0-9_-]{6,})/);
      if (m) return musicLinkTrack("youtube", "video", m[2]);
    }
    if (/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i.test(u.pathname)) {
      let file = u.pathname.split("/").pop() || "audio";
      try { file = decodeURIComponent(file); } catch (_e) { /* conserva el nombre escapado */ }
      return {
        provider: "direct",
        provider_type: "audio",
        provider_track_id: "",
        title: file.replace(/\.[^.]+$/, "") || "Audio externo",
        artist: "",
        artwork_url: "",
        preview_url: u.href,
        start_seconds: 0,
        duration_seconds: null,
        license: "Enlace de audio",
      };
    }
    return null;
  }

  function attachLabel(kind) {
    if (kind === "image") return t("attach_image");
    if (kind === "video") return t("attach_video");
    if (kind === "audio") return t("attach_audio");
    return t("attach_file");
  }

  function attachHtml(m) {
    const p = m && m.attachment_path;
    if (!p) return "";
    const name = esc(m.attachment_name || "");
    const kind = m.attachment_type || "file";
    if (kind === "image") return `<img class="msg-img" alt="${name || esc(t("attach_image"))}" data-chatfile="${esc(p)}">`;
    if (kind === "video") return `<video class="msg-media" controls preload="metadata" data-chatfile="${esc(p)}"></video>`;
    if (kind === "audio") return `<audio class="msg-media" controls preload="none" data-chatfile="${esc(p)}"></audio>`;
    return `<a class="msg-file" href="#" target="_blank" rel="noopener" download="${name}" data-chatfile="${esc(p)}">${icon("file")}<span>${name || esc(t("attach_file"))}</span></a>`;
  }

  // Los adjuntos del chat viven en un bucket privado: se piden enlaces
  // firmados de una hora justo antes de mostrarlos.
  async function hydrateFiles(root) {
    if (!root || !api || typeof api.signChatFiles !== "function") return;
    const els = $$("[data-chatfile]", root).filter((el) => !el.dataset.filled);
    if (!els.length) return;
    const paths = [...new Set(els.map((el) => el.dataset.chatfile))];
    let map = {};
    try { map = await api.signChatFiles(paths); } catch (e) { return; }
    els.forEach((el) => {
      const url = map[el.dataset.chatfile];
      if (!url) return;
      el.dataset.filled = "1";
      if (el.tagName === "A") el.href = url;
      else el.src = url;
    });
  }

  function liveBar(rows) {
    const items = rows.map((l) => `<button class="story live" type="button" data-live="${esc(l.id)}" aria-label="${esc(t("live_join"))}: ${esc(l.title || "")}">
      <span class="ring live">${avatar(l.host || {}, "story")}</span>
      <span class="story-name">${esc((l.host && l.host.username) || t("someone"))}</span>
      <i class="live-tag">${t("live")}</i></button>`);
    items.unshift(`<button class="story add live-start" type="button" data-live-start aria-label="${esc(t("live_start"))}">
      <span class="ring none"><i class="add-dot">+</i></span><span class="story-name">${esc(t("live_start"))}</span></button>`);
    return `<div class="lives card" role="list">${items.join("")}</div>`;
  }

  function storyBar(groups) {
    const seen = getSeen();
    const mine = groups.find((g) => g.user.id === me.id);
    const items = groups.map((g, i) => {
      const allSeen = g.stories.every((s) => seen.has(s.id));
      const cf = groupHasCf(g);
      const label = g.user.id === me.id ? t("your_story") : g.user.username;
      return `<button class="story ${allSeen ? "seen" : ""} ${cf ? "cf" : ""}" data-story="${i}" aria-label="${esc(t("view_story", { u: g.user.username }))}">
        <span class="ring ${cf ? "cf" : ""}">${avatar(g.user, "story")}</span><span class="story-name">${esc(label)}</span>${cf ? '<i class="cf-dot" aria-hidden="true"></i>' : ""}</button>`;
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

  // ------------------------------------------------------------ visor de historias
  function openStories(groups, gi, opts = {}) {
    const dlg = $("#storyDialog");
    let si = 0;
    let timer = null;
    let audio = null;
    let muted = false;
    let paused = false;
    let endAt = 0;
    let remain = 0;
    let musicOpen = false;

    const cur = () => (groups[gi] && groups[gi].stories[si]) || null;

    function clearTimer() { clearTimeout(timer); timer = null; }
    function stopMedia() {
      const v = $("video", dlg);
      if (v) v.pause();
      const player = $("[data-player]", dlg);
      if (player) { player.innerHTML = ""; player.hidden = true; }
      musicOpen = false;
      if (audio) { try { audio.pause(); } catch (e) { /* nada */ } audio = null; }
    }
    function close() {
      clearTimer();
      stopMedia();
      if (dlg.open) dlg.close();
    }
    function schedule(ms) {
      clearTimer();
      remain = ms;
      endAt = Date.now() + ms;
      timer = setTimeout(next, ms);
    }
    function pause() {
      if (paused) return;
      paused = true;
      if (timer) { clearTimer(); remain = Math.max(400, endAt - Date.now()); }
      const v = $("video", dlg);
      if (v) v.pause();
      if (audio) audio.pause();
      $(".story-stage", dlg)?.classList.add("paused");
    }
    function resume() {
      if (!paused) return;
      paused = false;
      const v = $("video", dlg);
      if (v) v.play().catch(() => {});
      if (audio) audio.play().catch(() => {});
      $(".story-stage", dlg)?.classList.remove("paused");
      if (timer) schedule(remain || 5000);
    }
    function next() {
      const g = groups[gi];
      if (!g) return close();
      if (si < g.stories.length - 1) { si++; return show(); }
      if (gi < groups.length - 1) { gi++; si = 0; return show(); }
      return close();
    }
    function prev() {
      if (si > 0) si--;
      else if (gi > 0) { gi--; si = groups[gi].stories.length - 1; }
      else si = 0;
      show();
    }

    function show() {
      clearTimer();
      stopMedia();
      paused = false;
      const g = groups[gi];
      if (!g || !g.stories.length) return close();
      if (si >= g.stories.length) return next();
      const st = g.stories[si];
      if (!st) return close();
      const own = g.user.id === me.id;
      if (!own) { markSeen(st.id); api.markStoryView(st.id).catch(() => {}); }
      const src = storySrc(st);
      const cf = isCf(st);
      dlg.innerHTML = `
        <div class="story-frame ${cf ? "cf" : ""}">
          <div class="story-bars">${g.stories.map((_, i) =>
            `<span class="${i < si ? "done" : ""}"><i class="${i === si ? "run" : ""}"></i></span>`).join("")}</div>
          <header class="story-head">
            <span class="ring sm ${cf ? "cf" : ""}">${avatar(g.user, "sm")}</span>
            <span class="story-who"><strong>${esc(g.user.username)}</strong><span class="small muted">${timeAgo(st.created_at)}</span></span>
            ${cf ? `<span class="aud-badge cf">${icon("star")}${esc(t("aud_close_friends"))}</span>` : ""}
            ${st.music ? `<button class="icon-btn" type="button" data-snd aria-label="${t("sound_off")}">${icon(muted ? "mute" : "sound")}</button>` : ""}
            <button class="icon-btn push" type="button" data-close aria-label="${t("close")}">${icon("close")}</button>
          </header>
          <div class="story-stage" id="stage" ${cf ? 'data-cf="1"' : ""}>
            ${!src
              ? `<div class="story-fail"><strong>${t("story_unavailable")}</strong><span class="muted small">${t("story_unavailable_text")}</span></div>`
              : st.media_type === "video"
                ? `<video class="story-media" src="${esc(src)}" autoplay playsinline ${muted ? "muted" : ""}></video>`
                : `<img class="story-media" src="${esc(src)}" alt="${esc(t("story_by", { u: g.user.username }))}">`}
            <div class="story-ovs">${overlayHtml(st.overlays)}</div>
            ${musicChip(st.music)}
            ${st.music ? `<button class="story-music-play" type="button" data-music-play aria-label="Reproducir música">${icon("play")}<span>Reproducir</span></button>` : ""}
            ${st.music ? `<div class="story-player" data-player hidden></div>` : ""}
            ${cf ? `<span class="cf-watermark">${icon("star")}${esc(t("aud_close_friends"))}</span>` : ""}
          </div>
          <button class="story-nav prev" type="button" aria-label="${t("prev")}"></button>
          <button class="story-nav next" type="button" aria-label="${t("next")}"></button>
          <footer class="story-foot">
            ${own ? `
              <div class="story-owner">
                <button class="btn small ghost" type="button" data-views>${icon("eye")}<span>${t("view_story_views")}</span></button>
                <button class="btn small ghost" type="button" data-hl>${icon("star")}<span>${t("add_highlight")}</span></button>
                <button class="btn small ghost" type="button" data-del aria-label="${t("delete_story")}">${icon("trash")}</button>
              </div>` : `
              <div class="story-reacts">${REACTIONS.map((r) =>
                `<button type="button" data-react="${r}" aria-label="${esc(r)}">${r}</button>`).join("")}</div>
              <form class="story-reply" data-reply>
                <input name="body" maxlength="500" placeholder="${t("reply_ph", { u: g.user.username })}" autocomplete="off" aria-label="${t("reply")}">
                <button class="btn primary small" type="submit">${t("send")}</button>
              </form>`}
          </footer>
        </div>`;

      const bar = $(".run", dlg);
      if (st.media_type === "video" && src) {
        const v = $("video", dlg);
        if (bar) bar.style.animationDuration = "15s";
        if (v) {
          v.muted = muted;
          v.onloadedmetadata = () => {
            if (isFinite(v.duration) && bar) {
              bar.style.animation = "none";
              void bar.offsetWidth;
              bar.style.animation = "";
              bar.style.animationDuration = `${v.duration}s`;
            }
          };
          v.onended = next;
          v.onerror = () => { if (!own) schedule(4000); };
          v.play().catch(() => {});
        }
      } else if (bar) {
        bar.style.animationDuration = "5s";
        schedule(5000);
      }

      const previewUrl = musicPreviewUrl(st.music);
      if (previewUrl) {
        try {
          audio = new Audio(previewUrl);
          audio.loop = true;
          audio.muted = muted;
          audio.preload = "auto";
          if (st.music.start_seconds) audio.currentTime = Number(st.music.start_seconds) || 0;
          audio.play().catch(() => {
            // The native player remains available after a user opens the Story.
          });
        } catch (e) { audio = null; }
      }

      const stage = $("#stage", dlg);
      if (stage) {
        stage.addEventListener("pointerdown", (e) => {
          if (e.target.closest("[data-react]")) return;
          pause();
        });
        stage.addEventListener("pointerup", () => { if (!musicOpen) resume(); });
        stage.addEventListener("pointercancel", () => { if (!musicOpen) resume(); });
      }

      $(".prev", dlg).onclick = (e) => { e.stopPropagation(); prev(); };
      $(".next", dlg).onclick = (e) => { e.stopPropagation(); next(); };
      $$("[data-close]", dlg).forEach((b) => { b.onclick = close; });

      const snd = $("[data-snd]", dlg);
      if (snd) {
        snd.onclick = () => {
          muted = !muted;
          const v = $("video", dlg);
          if (v) v.muted = muted;
          if (audio) {
            audio.muted = muted;
            // Si el navegador bloqueó el autoplay, este toque ya permite sonar.
            if (!muted && audio.paused) audio.play().catch(() => {});
          }
          snd.innerHTML = icon(muted ? "mute" : "sound");
          snd.setAttribute("aria-label", muted ? t("sound_on") : t("sound_off"));
        };
      }

      const chipEl = $(".music-chip", dlg);
      const playerEl = $("[data-player]", dlg);
      const playBtn = $("[data-music-play]", dlg);
      if (chipEl && playerEl) {
        chipEl.classList.add("ext");
        chipEl.setAttribute("role", "button");
        chipEl.tabIndex = 0;
        const stopIt = (e) => e.stopPropagation();
        // Si no hay vista previa o el audio falla, se usa el reproductor
        // oficial y, como último recurso, el enlace público de la canción.
        const renderFallback = () => {
          const embedUrl = musicEmbedUrl(st.music);
          if (embedUrl) {
            playerEl.innerHTML = `<iframe src="${esc(embedUrl)}" title="${esc(st.music.title || musicProviderLabel(st.music))}" loading="lazy" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" allowfullscreen></iframe>`;
            playerEl.classList.toggle("sp", st.music.provider === "spotify");
            return true;
          }
          const external = musicOpenUrl(st.music);
          if (external) {
            playerEl.innerHTML = `<a class="music-open" href="${esc(external)}" target="_blank" rel="noopener">${icon("music")}<span>${esc(t("music_open_external"))}</span></a>`;
            return true;
          }
          playerEl.innerHTML = `<p class="music-error">${esc(t("music_source_error"))}</p>`;
          return false;
        };
        const togglePlayer = (e) => {
          if (e) e.stopPropagation();
          if (playerEl.hidden) {
            const preview = musicPreviewUrl(st.music);
            playerEl.hidden = false;
            playerEl.classList.remove("sp");
            musicOpen = true;
            pause();
            if (playBtn) playBtn.innerHTML = `${icon("close")}<span>Cerrar</span>`;
            if (preview) {
              if (audio) audio.pause();
              playerEl.innerHTML = `<audio class="nexa-story-audio" controls autoplay preload="metadata" src="${esc(preview)}"></audio>`;
              const previewPlayer = $("audio", playerEl);
              if (previewPlayer) {
                previewPlayer.muted = muted;
                const start = Number(st.music.start_seconds) || 0;
                previewPlayer.addEventListener("loadedmetadata", () => {
                  if (start > 0) previewPlayer.currentTime = start;
                }, { once: true });
                previewPlayer.addEventListener("error", () => { renderFallback(); }, { once: true });
                previewPlayer.play().catch(() => {});
              }
            } else {
              renderFallback();
            }
          } else {
            playerEl.innerHTML = "";
            playerEl.hidden = true;
            playerEl.classList.remove("sp");
            musicOpen = false;
            if (playBtn) playBtn.innerHTML = `${icon("play")}<span>Reproducir</span>`;
            resume();
          }
        };
        chipEl.addEventListener("pointerdown", stopIt);
        chipEl.addEventListener("pointerup", stopIt);
        chipEl.onclick = togglePlayer;
        chipEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); togglePlayer(e); }
        });
        if (playBtn) {
          playBtn.addEventListener("pointerdown", stopIt);
          playBtn.addEventListener("pointerup", stopIt);
          playBtn.onclick = togglePlayer;
        }
        playerEl.addEventListener("pointerdown", stopIt);
        playerEl.addEventListener("pointerup", stopIt);
      }

      const reply = $("[data-reply]", dlg);
      if (reply) {
        reply.onsubmit = async (e) => {
          e.preventDefault();
          const input = reply.elements.body;
          const body = input.value.trim();
          if (!body) return;
          input.value = "";
          try {
            await api.sendMessage(g.user.id, body);
            toast(t("reply_sent", { u: g.user.username }));
          } catch (ex) { toast(ex.message, "error"); }
        };
      }

      $$("[data-react]", dlg).forEach((b) => {
        b.onclick = async () => {
          try { await api.reactStory(st.id, b.dataset.react); toast(`${b.dataset.react} ${t("react_sent")}`); }
          catch (ex) { toast(ex.message, "error"); }
        };
      });

      const viewsBtn = $("[data-views]", dlg);
      if (viewsBtn) {
        viewsBtn.onclick = () => openUserList(t("story_viewers"), () => api.storyViewers(st.id));
      }
      const hl = $("[data-hl]", dlg);
      if (hl) {
        hl.onclick = async () => {
          const title = await askText(t("highlight_title"), t("highlight"), t("highlight"));
          if (!title) return;
          try {
            const res = await api.saveStoryHighlight({ title, storyIds: [st.id] });
            toast(t(res.created ? "highlight_saved" : (res.added ? "highlight_added" : "highlight_already")));
          } catch (ex) { toast(ex.message, "error"); }
        };
      }
      const del = $("[data-del]", dlg);
      if (del) {
        del.onclick = async () => {
          if (!confirm(t("confirm_delete_story"))) return;
          try {
            await api.deleteStory(st.id);
            g.stories.splice(si, 1);
            toast(t("story_deleted"));
            if (!g.stories.length) {
              groups.splice(gi, 1);
              if (!groups.length) return close();
              si = 0;
              if (gi >= groups.length) gi = groups.length - 1;
            } else if (si >= g.stories.length) si = g.stories.length - 1;
            show();
          } catch (ex) { toast(ex.message, "error"); }
        };
      }
    }

    dlg.onclose = () => { clearTimer(); stopMedia(); dlg.innerHTML = ""; refreshStoryRings(); };
    dlg.showModal();
    show();
  }

  // ------------------------------------------------------------ editor de historias
  function askText(title, value = "", placeholder = "", maxLength = 40) {
    const dlg = $("#listDialog");
    return new Promise((resolve) => {
      let done = false;
      dlg.innerHTML = `
        <form class="dlg-form">
          <div class="dlg-head"><h2>${esc(title)}</h2>
            <button type="button" class="icon-btn" data-x aria-label="${t("close")}">${icon("close")}</button></div>
          <div class="dlg-body stack">
            <input name="v" class="input" maxlength="${Number(maxLength) || 40}" value="${esc(value)}" placeholder="${esc(placeholder)}" aria-label="${esc(title)}">
            <div class="row"><button class="btn primary" type="submit">${t("save")}</button></div>
          </div>
        </form>`;
      const finish = (v) => {
        if (done) return;
        done = true;
        dlg.close();
        resolve(v);
      };
      dlg.onclose = () => finish(null);
      $("[data-x]", dlg).onclick = () => finish(null);
      $("form", dlg).onsubmit = (e) => { e.preventDefault(); finish($("input", dlg).value.trim()); };
      dlg.showModal();
      setTimeout(() => $("input", dlg)?.focus(), 40);
    });
  }

  // Reproductor sencillo para la música de una nota.
  let noteAudio = null;
  function playNotePreview(src) {
    if (!src) return;
    if (noteAudio && noteAudio.src === src) {
      if (noteAudio.paused) noteAudio.play().catch(() => toast(t("music_playback_error"), "error"));
      else noteAudio.pause();
      return;
    }
    if (noteAudio) noteAudio.pause();
    noteAudio = new Audio(src);
    noteAudio.play().catch(() => toast(t("music_playback_error"), "error"));
  }

  // Compositor de nota: texto corto y, si quieres, una canción.
  function openNoteEditor(mine) {
    const dlg = document.createElement("dialog");
    dlg.className = "dialog";
    document.body.appendChild(dlg);
    return new Promise((resolve) => {
      let music = (mine && mine.music) || null;
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        try { dlg.close(); } catch (_e) { /* ya cerrado */ }
        dlg.remove();
        resolve(value);
      };
      dlg.innerHTML = `
        <form class="dlg-form">
          <div class="dlg-head"><h2>${esc(t(mine ? "edit_note" : "add_note"))}</h2>
            <button type="button" class="icon-btn" data-x aria-label="${t("close")}">${icon("close")}</button></div>
          <div class="dlg-body stack">
            <label class="field"><span>${t("note_label")}</span>
              <input class="input" name="body" maxlength="60" value="${esc((mine && mine.body) || "")}" placeholder="${esc(t("note_placeholder"))}" autocomplete="off"></label>
            <div class="note-music-row" data-notemusic></div>
            <button class="btn ghost small" type="button" data-notemusic-add>${icon("music")}${t("note_add_music")}</button>
            <p class="form-error" role="alert"></p>
            <div class="row"><button class="btn primary" type="submit">${t("save")}</button></div>
          </div>
        </form>`;
      const paintMusic = () => {
        const box = $("[data-notemusic]", dlg);
        const add = $("[data-notemusic-add]", dlg);
        if (!box) return;
        box.innerHTML = music
          ? `<span class="music-chip">${musicChipInner(music)}</span>
             <button class="icon-btn" type="button" data-notemusic-del aria-label="${t("remove_music")}">${icon("close")}</button>`
          : "";
        if (add) add.hidden = !!music;
        const del = $("[data-notemusic-del]", dlg);
        if (del) del.onclick = () => { music = null; paintMusic(); };
      };
      const add = $("[data-notemusic-add]", dlg);
      if (add) add.onclick = () => openMusicPicker((m) => { music = m; paintMusic(); }, { upload: false });
      $("[data-x]", dlg).onclick = () => finish(null);
      dlg.onclose = () => finish(null);
      $("form", dlg).onsubmit = (event) => {
        event.preventDefault();
        const body = ($("input[name=body]", dlg)?.value || "").trim();
        const err = $(".form-error", dlg);
        if (!body) { if (err) err.textContent = t("note_empty"); return; }
        finish({ body, music });
      };
      paintMusic();
      dlg.showModal();
      setTimeout(() => $("input[name=body]", dlg)?.focus(), 40);
    });
  }

  function askMessageText(title, value = "") {
    const dlg = $("#listDialog");
    return new Promise((resolve) => {
      let done = false;
      dlg.innerHTML = `
        <form class="dlg-form">
          <div class="dlg-head"><h2>${esc(title)}</h2>
            <button type="button" class="icon-btn" data-x aria-label="${t("close")}">${icon("close")}</button></div>
          <div class="dlg-body stack">
            <textarea name="body" maxlength="2000" rows="4" aria-label="${esc(title)}">${esc(value)}</textarea>
            <div class="row"><button class="btn primary" type="submit">${t("save")}</button></div>
          </div>
        </form>`;
      const finish = (text) => {
        if (done) return;
        done = true;
        dlg.close();
        resolve(text);
      };
      dlg.onclose = () => finish(null);
      $("[data-x]", dlg).onclick = () => finish(null);
      $("form", dlg).onsubmit = (event) => {
        event.preventDefault();
        finish($("textarea", dlg).value.trim());
      };
      dlg.showModal();
      setTimeout(() => $("textarea", dlg)?.focus(), 40);
    });
  }

  function openMusicPicker(cb, opts = {}) {
    const allowUpload = opts.upload !== false;
    const dlg = $("#listDialog");
    dlg.innerHTML = `
      <div class="dlg-head"><h2>${t("music_pick")}</h2>
        <button type="button" class="icon-btn" data-x aria-label="${t("close")}">${icon("close")}</button></div>
      <div class="dlg-body">
        <label class="btn ghost small music-upload"${allowUpload ? "" : " hidden"}>
          ${icon("music")}<span>${t("music_upload")}</span>
          <input id="musicFile" type="file" accept="audio/*,.mp3,.m4a,.aac,.ogg,.opus,.wav,.flac" aria-label="${t("music_upload")}">
        </label>
        <p class="muted small"${allowUpload ? "" : " hidden"}>${t("music_upload_hint")}</p>
        <label class="btn ghost small music-upload">
          ${icon("music")}<span>${t("music_catalog_upload")}</span>
          <input id="musicCatFile" type="file" accept="audio/*,video/mp4,.mp3,.m4a,.aac,.ogg,.opus,.wav,.flac,.mp4" aria-label="${t("music_catalog_upload")}">
        </label>
        <p class="muted small">${t("music_catalog_upload_hint")}</p>
        <div class="music-link">
          <input class="input" id="mlink" type="url" placeholder="${t("music_link_ph")}" aria-label="${t("music_link_ph")}" autocomplete="off">
          <button class="btn ghost small" type="button" data-mlink>${t("music_link_add")}</button>
        </div>
        <p class="form-error" data-mlerr></p>
        <label class="search-box small">${icon("search")}<input type="search" id="mq" placeholder="${t("music_search")}" aria-label="${t("music_search")}"></label>
        <div id="mpres" class="list"></div>
        <div id="mres" class="list"></div>
      </div>`;
    $("[data-x]", dlg).onclick = () => dlg.close();
    const box = $("#mres", dlg);
    const pbox = $("#mpres", dlg);
    const err = $("[data-mlerr]", dlg);

    const pick = (m) => {
      dlg.close();
      cb({
        provider: m.provider || "", provider_type: m.provider_type || "track",
        provider_track_id: m.provider_track_id || "",
        title: m.title || "", artist: m.artist || "",
        artwork_url: m.artwork_url || "", preview_url: m.preview_url || "",
        start_seconds: Number(m.start_seconds) || 0, duration_seconds: m.duration_seconds || null,
        license: m.license || "", territories: m.territories || [], lyrics: m.lyrics || null,
        upload_file: m.upload_file || null,
      });
    };

    const songRow = (m, i, attr) => `
      <button class="song-row" type="button" ${attr}="${i}">
        ${m.artwork_url ? `<img class="song-art" src="${esc(m.artwork_url)}" alt="">` : `<span class="song-art">${icon("music")}</span>`}
        <span class="song-meta"><strong>${esc(m.title || musicProviderLabel(m))}</strong><span class="muted small">${esc(m.artist || "")}</span></span>
        ${musicProviderLabel(m) ? `<span class="pill">${esc(musicProviderLabel(m))}</span>` : ""}
      </button>`;

    const drawCatalog = (rows) => {
      if (!rows || !rows.length) {
        box.innerHTML = `<div class="empty small"><p class="muted">${t("music_empty")}</p><p class="muted small">${t("music_empty_text")}</p></div>`;
        return;
      }
      box.innerHTML = `<p class="music-block-title">${t("music_catalog")}</p>` + rows.map((m, i) => songRow(m, i, "data-song")).join("");
      $$("[data-song]", box).forEach((b) => {
        b.onclick = () => pick(rows[Number(b.dataset.song)]);
      });
    };

    const drawProviders = (res, q) => {
      if (!q) { pbox.innerHTML = ""; return; }
      const rows = (res && res.tracks) || [];
      if (!rows.length) {
        pbox.innerHTML = res && res.notConfigured ? `<p class="muted small">${t("music_need_config")}</p>` : "";
        return;
      }
      pbox.innerHTML = `<p class="music-block-title">${t("music_sources")}</p>` + rows.map((m, i) => songRow(m, i, "data-prow")).join("");
      $$("[data-prow]", pbox).forEach((b) => {
        b.onclick = () => pick(rows[Number(b.dataset.prow)]);
      });
    };

    const addLink = () => {
      err.textContent = "";
      const parsed = parseMusicLink($("#mlink", dlg).value);
      if (!parsed) { err.textContent = t("music_link_bad"); return; }
      pick(parsed);
    };
    $("[data-mlink]", dlg).onclick = addLink;
    $("#mlink", dlg).addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); addLink(); }
    });
    $("#musicFile", dlg).addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const audioFile = file.type.startsWith("audio/") ||
        /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i.test(file.name);
      if (!audioFile || file.size > 15 * 1024 * 1024) {
        err.textContent = file.size > 15 * 1024 * 1024 ? t("music_upload_size") : t("music_upload_type");
        e.target.value = "";
        return;
      }
      pick({
        provider: "upload",
        provider_type: "audio",
        title: file.name.replace(/\.[^.]+$/, ""),
        artist: "Audio propio",
        license: "Subido por el usuario",
        upload_file: file,
      });
    });

    // Añadir un audio al catálogo compartido: se sube al bucket y queda como
    // una canción más, disponible para todos y reproducible desde el catálogo.
    const catFile = $("#musicCatFile", dlg);
    if (catFile) catFile.addEventListener("change", async (e) => {
      const input = e.target;
      const file = input.files && input.files[0];
      input.value = "";
      if (!file) return;
      err.textContent = "";
      if (typeof api.uploadCatalogAudio !== "function") {
        err.textContent = t("music_catalog_upload_off");
        return;
      }
      const label = catFile.querySelector("span");
      const previous = label ? label.textContent : "";
      if (label) label.textContent = t("music_catalog_uploading");
      try {
        await api.uploadCatalogAudio(file, { title: file.name.replace(/\.[^.]+$/, "") });
        toast(t("music_catalog_uploaded"));
        drawCatalog(await api.musicSearch(""));
      } catch (ex) {
        err.textContent = (ex && ex.message) ? ex.message : t("music_catalog_upload_off");
      } finally {
        if (label) label.textContent = previous;
      }
    });

    let timer = null;
    $("#mq", dlg).addEventListener("input", (e) => {
      clearTimeout(timer);
      const q = e.target.value.trim();
      timer = setTimeout(async () => {
        try { drawCatalog(await api.musicSearch(q)); } catch (ex) { box.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; }
        if (typeof api.musicProvidersSearch === "function") {
          try { drawProviders(await api.musicProvidersSearch(q), q); } catch (ex) { pbox.innerHTML = ""; }
        }
      }, 220);
    });
    dlg.showModal();
    api.musicSearch("").then(drawCatalog).catch((e) => {
      box.innerHTML = `<p class="form-error">${esc(e.message)}</p>`;
    });
  }

  function openStoryEditor(presetFile) {
    const dlg = $("#editorDialog");
    let file = presetFile || null;
    let extraFiles = [];
    let mediaType = file ? (file.type.startsWith("video/") ? "video" : "image") : null;
    let overlays = [];
    let sel = -1;
    let hist = [];
    let future = [];
    let rot = 0;
    let music = null;
    let zTop = 0;
    let audience = "followers";
    let customIds = new Set();
    let previewUrl = null;
    let drawing = false;
    let stageEl = null;

    dlg.innerHTML = `
      <div class="ed">
        <header class="ed-head">
          <button type="button" class="icon-btn" data-x aria-label="${t("close")}">${icon("close")}</button>
          <strong class="ed-title">${t("story_editor")}</strong>
          <span class="row ed-actions">
            <button type="button" class="icon-btn" data-undo aria-label="${t("undo")}" disabled>${icon("undo")}</button>
            <button type="button" class="icon-btn" data-redo aria-label="${t("redo")}" disabled>${icon("redo")}</button>
            <button type="button" class="btn primary small" data-go disabled>${t("next")}</button>
          </span>
        </header>
        <div class="ed-stage" id="edStage">
          <div class="ed-media" id="edMedia"></div>
          <div class="ed-ovs" id="edOvs"></div>
          <div class="ed-music" id="edMusic" hidden></div>
          <canvas class="ed-canvas" id="edCanvas" hidden></canvas>
          <label class="ed-empty" id="edEmpty">
            ${icon("camera", "big")}<strong>${t("choose_media")}</strong>
            <span class="muted small">${t("hint_story")}</span>
            <input type="file" accept="image/*,video/*" id="edFile" multiple hidden>
          </label>
        </div>
        <div class="ed-toolbar" id="edTools" hidden>
          <button type="button" data-tool="text">${icon("text")}<span>${t("add_text")}</span></button>
          <button type="button" data-tool="emoji">${icon("sticker")}<span>${t("sticker")}</span></button>
          <button type="button" data-tool="draw">${icon("pen")}<span>${t("draw")}</span></button>
          <button type="button" data-tool="music">${icon("music")}<span>${t("music")}</span></button>
          <button type="button" data-tool="rotate">${icon("rotate")}<span>${t("rotate")}</span></button>
        </div>
        <p class="muted small ed-batch" id="edBatch" hidden></p>
        <div class="ed-textbar" id="edTextbar" hidden>
          <input class="input" id="edTextInput" maxlength="120" placeholder="${t("text_ph")}" aria-label="${t("add_text")}">
          <div class="swatches">${TEXT_COLORS.map((c) => `<button type="button" class="swatch" data-color="${c}" style="background:${c}" aria-label="${c}"></button>`).join("")}</div>
          <button type="button" class="btn small" data-textdone>${t("done")}</button>
        </div>
        <div class="ed-emojis" id="edEmojis" hidden>${EMOJIS.map((e) => `<button type="button" data-emoji="${e}" aria-label="${e}">${e}</button>`).join("")}</div>
      </div>
      <div class="ed-publish" id="edPub" hidden>
        <header class="ed-head">
          <button type="button" class="icon-btn" data-pubBack aria-label="${t("back")}">${icon("back")}</button>
          <strong class="ed-title">${t("share_story")}</strong>
        </header>
        <div class="ed-pub-body">
          <p class="muted small">${t("story_audience")}</p>
          <div class="aud-list" id="audList">
            <button type="button" class="aud-opt" data-a="followers">
              <span class="aud-ico">${icon("users")}</span>
              <span class="aud-txt"><strong>${t("aud_followers")}</strong><em>${t("aud_followers_sub")}</em></span>
            </button>
            <button type="button" class="aud-opt cf" data-a="close_friends">
              <span class="aud-ico">${icon("star")}</span>
              <span class="aud-txt"><strong>${t("aud_close_friends")}</strong><em>${t("aud_close_friends_sub")}</em></span>
            </button>
            <button type="button" class="aud-opt" data-a="custom">
              <span class="aud-ico">${icon("user")}</span>
              <span class="aud-txt"><strong>${t("aud_custom")}</strong><em>${t("aud_custom_sub")}</em></span>
            </button>
          </div>
          <div class="ed-custom" id="audCustom" hidden>
            <label class="search-box small">${icon("search")}<input type="search" id="audQ" placeholder="${t("search_person")}" aria-label="${t("search_person")}"></label>
            <div class="list" id="audRes"></div>
            <p class="muted small" id="audCount"></p>
          </div>
          <button type="button" class="btn primary block" data-pub>${t("share_story")}</button>
        </div>
      </div>`;

    const setHist = () => {
      const u = $("[data-undo]", dlg);
      const r = $("[data-redo]", dlg);
      if (u) u.disabled = !hist.length;
      if (r) r.disabled = !future.length;
    };
    const snapshot = () => {
      hist.push(JSON.stringify(overlays));
      if (hist.length > 40) hist.shift();
      future = [];
      setHist();
    };
    const restore = (json) => {
      overlays = JSON.parse(json);
      sel = -1;
      paintOverlays();
    };

    function paintOverlays() {
      const box = $("#edOvs", dlg);
      if (!box) return;
      box.innerHTML = overlays.map((o, i) => {
        const tr = `translate(-50%,-50%) rotate(${Number(o.rot) || 0}deg) scale(${Number(o.scale) || 1})`;
        const pos = `left:${o.x}%;top:${o.y}%;z-index:${o.z || i + 1};transform:${tr};`;
        const inner = o.type === "image"
          ? `<img alt="" src="${esc(o.src)}" style="width:${Number(o.w) || 100}%">`
          : `<span style="color:${esc(o.color || "#fff")};font-size:${((Number(o.size) || 110) / 19.2).toFixed(2)}cqh;text-shadow:0 2px 14px rgba(0,0,0,.5)">${esc(o.text)}</span>`;
        return `<div class="ed-ov ${i === sel ? "on" : ""}" data-ov="${i}" style="${pos}">${inner}
          <span class="h-scale" data-h="scale" aria-hidden="true"></span>
          <span class="h-rot" data-h="rot" aria-hidden="true"></span>
          <button type="button" class="h-del" data-h="del" aria-label="${t("delete_el")}">×</button></div>`;
      }).join("");
      const tb = $("#edTextbar", dlg);
      const selText = sel >= 0 && overlays[sel] && overlays[sel].type === "text" && !overlays[sel].emojiOnly;
      if (tb) {
        tb.hidden = !selText;
        if (selText) $("#edTextInput", dlg).value = overlays[sel].text || "";
      }
    }

    function addOverlay(o) {
      snapshot();
      zTop += 1;
      o.z = zTop;
      overlays.push(o);
      sel = overlays.length - 1;
      paintOverlays();
    }

    function setMedia(f) {
      if (!f) return;
      if (!/^image\/|^video\//.test(f.type)) { toast(t("e_only_media"), "error"); return; }
      if (f.size > 50 * 1024 * 1024) { toast(t("e_file_big", { mb: 50 }), "error"); return; }
      file = f;
      mediaType = f.type.startsWith("video/") ? "video" : "image";
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(f);
      $("#edEmpty", dlg).hidden = true;
      $("#edMedia", dlg).innerHTML = mediaType === "video"
        ? `<video src="${previewUrl}" playsinline autoplay loop muted></video>`
        : `<img src="${previewUrl}" alt="${t("preview")}">`;
      $("#edTools", dlg).hidden = false;
      $("[data-go]", dlg).disabled = false;
      applyRot();
    }

    function applyRot() {
      const m = $("#edMedia", dlg).firstElementChild;
      if (m) m.style.transform = `rotate(${rot}deg)`;
    }

    const paintBatch = () => {
      const note = $("#edBatch", dlg);
      if (!note) return;
      const total = 1 + extraFiles.length;
      note.hidden = total < 2;
      note.textContent = total > 1 ? t("stories_batch", { n: total }) : "";
    };
    const onFile = (e) => {
      const picked = Array.from(e.target.files || []);
      e.target.value = "";
      if (!picked.length) return;
      const usable = picked.filter((f) => /^image\/|^video\//.test(f.type) && f.size <= 50 * 1024 * 1024);
      if (!usable.length) { toast(t("e_only_media"), "error"); return; }
      if (usable.length !== picked.length) toast(t("e_only_media"), "error");
      extraFiles = usable.length > 1 ? usable.slice(1) : [];
      setMedia(usable[0]);
      paintBatch();
    };
    $("#edFile", dlg).onchange = onFile;

    $("[data-x]", dlg).onclick = () => dlg.close();
    $("[data-go]", dlg).onclick = () => {
      const pub = $("#edPub", dlg);
      pub.hidden = false;
      syncAud();
    };
    $("[data-pubBack]", dlg).onclick = () => { $("#edPub", dlg).hidden = true; };

    $("[data-undo]", dlg).onclick = () => {
      if (!hist.length) return;
      future.push(JSON.stringify(overlays));
      restore(hist.pop());
      setHist();
    };
    $("[data-redo]", dlg).onclick = () => {
      if (!future.length) return;
      hist.push(JSON.stringify(overlays));
      restore(future.pop());
      setHist();
    };

    $("[data-tool=text]", dlg).onclick = () => {
      addOverlay({ type: "text", text: "", color: "#fff", size: 110, x: 50, y: 50, scale: 1, rot: 0 });
      $("#edTextInput", dlg).value = "";
      $("#edTextInput", dlg).focus();
    };
    $("[data-tool=emoji]", dlg).onclick = () => {
      const box = $("#edEmojis", dlg);
      box.hidden = !box.hidden;
    };
    $$("[data-emoji]", dlg).forEach((b) => {
      b.onclick = () => {
        addOverlay({ type: "text", text: b.dataset.emoji, size: 260, x: 50, y: 40, scale: 1, rot: 0, emojiOnly: true });
        $("#edEmojis", dlg).hidden = true;
      };
    });
    const edMusic = $("#edMusic", dlg);
    const paintMusic = () => {
      if (!edMusic) return;
      edMusic.hidden = !music;
      edMusic.innerHTML = music
        ? `<span class="music-chip">${musicChipInner(music)}</span>
           <button class="icon-btn" type="button" data-musicdel aria-label="${t("remove_music")}">${icon("close")}</button>`
        : "";
      const delSong = $("[data-musicdel]", edMusic);
      if (delSong) delSong.onclick = () => { music = null; paintMusic(); };
    };
    $("[data-tool=music]", dlg).onclick = () => {
      openMusicPicker((m) => {
        music = m;
        paintMusic();
        toast(`${t("music_selected")}: ${m.title || musicProviderLabel(m)}`);
      });
    };
    $("[data-tool=rotate]", dlg).onclick = () => { rot = (rot + 90) % 360; applyRot(); };
    const removeSel = () => {
      if (sel < 0) return;
      snapshot();
      overlays.splice(sel, 1);
      sel = -1;
      paintOverlays();
    };
    const tdone = $("[data-textdone]", dlg);
    if (tdone) {
      tdone.onclick = () => {
        const o = sel >= 0 ? overlays[sel] : null;
        if (o && o.type === "text" && !String(o.text || "").trim()) { removeSel(); return; }
        sel = -1;
        paintOverlays();
      };
    }

    const textInput = $("#edTextInput", dlg);
    textInput.oninput = () => {
      if (sel < 0 || !overlays[sel] || overlays[sel].type !== "text") return;
      overlays[sel].text = textInput.value;
      const el = $(`.ed-ov[data-ov="${sel}"] span`, dlg);
      if (el) el.textContent = textInput.value;
    };
    $$("[data-color]", dlg).forEach((b) => {
      b.onclick = () => {
        if (sel < 0 || !overlays[sel]) return;
        snapshot();
        overlays[sel].color = b.dataset.color;
        paintOverlays();
      };
    });

    // Arrastrar, escalar y girar capas.
    let drag = null;
    $("#edOvs", dlg).addEventListener("pointerdown", (e) => {
      const handle = e.target.closest("[data-h]");
      const box = e.target.closest("[data-ov]");
      if (!box) return;
      const i = Number(box.dataset.ov);
      sel = i;
      paintOverlays();
      const stage = $("#edStage", dlg).getBoundingClientRect();
      if (handle && handle.dataset.h === "del") {
        snapshot();
        overlays.splice(i, 1);
        sel = -1;
        paintOverlays();
        return;
      }
      snapshot();
      drag = {
        i, mode: handle ? handle.dataset.h : "move",
        startX: e.clientX, startY: e.clientY,
        o: { ...overlays[i] },
        cx: stage.left + (stage.width * overlays[i].x) / 100,
        cy: stage.top + (stage.height * overlays[i].y) / 100,
        w: stage.width, h: stage.height,
      };
      e.preventDefault();
    });
    const onWinMove = (e) => {
      if (!drag) return;
      const o = overlays[drag.i];
      if (!o) return;
      if (drag.mode === "move") {
        o.x = Math.min(100, Math.max(0, drag.o.x + ((e.clientX - drag.startX) / drag.w) * 100));
        o.y = Math.min(100, Math.max(0, drag.o.y + ((e.clientY - drag.startY) / drag.h) * 100));
      } else if (drag.mode === "scale") {
        const d0 = Math.hypot(drag.startX - drag.cx, drag.startY - drag.cy) || 1;
        const d1 = Math.hypot(e.clientX - drag.cx, e.clientY - drag.cy);
        o.scale = Math.min(4, Math.max(0.3, (drag.o.scale || 1) * (d1 / d0)));
      } else if (drag.mode === "rot") {
        const a0 = Math.atan2(drag.startY - drag.cy, drag.startX - drag.cx);
        const a1 = Math.atan2(e.clientY - drag.cy, e.clientX - drag.cx);
        o.rot = (drag.o.rot || 0) + ((a1 - a0) * 180) / Math.PI;
      }
      paintOverlays();
    };
    const onWinUp = () => { drag = null; };
    window.addEventListener("pointermove", onWinMove);
    window.addEventListener("pointerup", onWinUp);

    // Dibujo a mano: cada trazo se convierte en una capa de imagen.
    const canvas = $("#edCanvas", dlg);
    let pen = null;
    const canvasPos = (e) => {
      const r = canvas.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
    };
    $("[data-tool=draw]", dlg).onclick = () => {
      drawing = !drawing;
      canvas.hidden = !drawing;
      canvas.classList.toggle("on", drawing);
      if (drawing) {
        const stage = $("#edStage", dlg).getBoundingClientRect();
        canvas.width = Math.min(720, Math.round(stage.width * 2));
        canvas.height = Math.round((canvas.width * 16) / 9);
        const ctx = canvas.getContext("2d");
        ctx.lineWidth = 6;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = "#fff";
        ctx.shadowColor = "rgba(0,0,0,.5)";
        ctx.shadowBlur = 6;
      }
    };
    canvas.addEventListener("pointerdown", (e) => {
      if (!drawing) return;
      pen = canvasPos(e);
      const ctx = canvas.getContext("2d");
      ctx.beginPath();
      ctx.moveTo(pen.x, pen.y);
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!pen) return;
      const p = canvasPos(e);
      const ctx = canvas.getContext("2d");
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    });
    canvas.addEventListener("pointerup", () => {
      if (!pen) return;
      pen = null;
      const data = canvas.toDataURL("image/png");
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      addOverlay({ type: "image", src: data, x: 50, y: 50, w: 100, scale: 1, rot: 0 });
    });

    // Audiencia
    function syncAud() {
      $$("[data-a]", dlg).forEach((b) => b.classList.toggle("on", b.dataset.a === audience));
      $("#audCustom", dlg).hidden = audience !== "custom";
      const c = $("#audCount", dlg);
      if (c) c.textContent = t("selected_count", { n: customIds.size });
    }
    $$("[data-a]", dlg).forEach((b) => {
      b.onclick = () => { audience = b.dataset.a; syncAud(); if (audience === "custom") loadCustom(""); };
    });

    let audTimer = null;
    async function loadCustom(q) {
      const box = $("#audRes", dlg);
      if (!box) return;
      try {
        const people = q ? await api.searchProfiles(q) : (await api.listFollows(me.id, "following")).slice(0, 30);
        const list = (q ? people : people).filter((u) => u.id !== me.id);
        box.innerHTML = list.length ? list.map((u) => `
          <button type="button" class="user-row" data-pick="${esc(u.id)}">
            ${avatar(u, "md")}<span class="user-meta"><strong>${esc(u.username)}</strong>${u.full_name ? `<span class="muted small">${esc(u.full_name)}</span>` : ""}</span>
            <span class="pick ${customIds.has(u.id) ? "on" : ""}">${icon(customIds.has(u.id) ? "check" : "plus")}</span>
          </button>`).join("") : `<p class="muted pad">${t("no_results")}</p>`;
        $$("[data-pick]", box).forEach((b) => {
          b.onclick = () => {
            const id = b.dataset.pick;
            if (customIds.has(id)) customIds.delete(id); else customIds.add(id);
            loadCustom($("#audQ", dlg).value.trim());
            syncAud();
          };
        });
      } catch (e) { box.innerHTML = `<p class="form-error">${esc(e.message)}</p>`; }
    }
    const audQ = $("#audQ", dlg);
    if (audQ) {
      audQ.addEventListener("input", (e) => {
        clearTimeout(audTimer);
        const q = e.target.value.trim();
        audTimer = setTimeout(() => loadCustom(q), 240);
      });
    }

    $("[data-pub]", dlg).onclick = async (e) => {
      const btn = e.currentTarget;
      const err = $(".form-error", dlg);
      if (err) err.textContent = "";
      if (!file) { toast(t("e_choose_media"), "error"); return; }
      if (audience === "custom" && !customIds.size) { toast(t("select_people"), "error"); return; }
      btn.disabled = true;
      btn.textContent = t("uploading");
      try {
        const batch = [file, ...extraFiles];
        for (let i = 0; i < batch.length; i += 1) {
          await api.createStory({
            file: batch[i], audience, music,
            overlays: i === 0 ? overlays.map((o) => ({ ...o })) : [],
            audienceIds: [...customIds],
          });
        }
        toast(batch.length > 1 ? t("stories_posted", { n: batch.length }) : t("story_posted"));
        dlg.close();
        go("#/");
      } catch (ex) {
        toast(ex.message || t("upload_failed"), "error");
        btn.disabled = false;
        btn.textContent = t("share_story");
      }
    };

    dlg.onclose = () => {
      window.removeEventListener("pointermove", onWinMove);
      window.removeEventListener("pointerup", onWinUp);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      $$("video", dlg).forEach((v) => v.pause());
      dlg.innerHTML = "";
      drag = null;
      pen = null;
    };
    dlg.showModal();
    if (file) setMedia(file);
    else setTimeout(() => $("#edFile", dlg)?.click(), 60);
    setHist();
  }
  // ---------------------------------------------------------------- views
  async function viewHome(tk) {
    const [groups, posts, lives] = await Promise.all([
      api.stories(), api.feed(), Promise.resolve(api.activeLives ? api.activeLives() : []).catch(() => []),
    ]);
    storyGroups = groups;
    const page = paint(tk, `
      ${liveBar(lives)}
      ${storyBar(groups)}
      <div class="feed">
        ${posts.length ? posts.map((p) => postCard(p)).join("") : emptyState(
          t("feed_empty"),
          t("feed_empty_text"),
          `<div class="row center"><a class="btn primary" href="#/search">${t("find_people")}</a><button class="btn" data-create="post">${t("create_post")}</button></div>`)}
      </div>`, "narrow");
    if (!page) return;
    $$("[data-story]", page).forEach((b) => { b.onclick = () => openStories(storyGroups, Number(b.dataset.story)); });
    const openLive = async (id) => {
      if (!window.NexaLive) return;
      try {
        const row = await api.live(id);
        if (!row || row.status !== "live") { toast(t("live_ended"), "error"); return; }
        window.NexaLive.start({ api, me, live: row, t, toast, onEnd: () => go("#/") });
      } catch (e) { toast(e.message, "error"); }
    };
    $$("[data-live]", page).forEach((b) => { b.onclick = () => openLive(b.dataset.live); });
    const liveStart = $("[data-live-start]", page);
    if (liveStart) liveStart.onclick = async () => {
      if (!window.NexaLive) return;
      const title = await askText(t("live_start"), "", t("live_title_ph"));
      if (!title) return;
      try {
        const row = await api.startLive(title);
        window.NexaLive.start({
          api, me, live: { ...row, host: { id: me.id, username: me.username } }, t, toast, onEnd: () => go("#/"),
        });
      } catch (e) { toast(e.message, "error"); }
    };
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
    const [stats, posts, following, hlList] = await Promise.all([
      api.stats(p.id), api.userPosts(p.id), mine ? Promise.resolve(false) : api.isFollowing(p.id),
      api.highlights(p.id).catch(() => []),
    ]);
    let isFollowing = following;
    let tab = "posts";
    const hlRow = (h) => `
      <button class="hl" type="button" data-hl="${esc(h.id)}">
        <span class="hl-ring">${h.cover && storySrc(h.cover) ? `<img src="${esc(storySrc(h.cover))}" alt="">` : icon("star")}</span>
        <span class="hl-name">${esc(h.title || t("highlight"))}</span>
      </button>`;
    const hlHtml = (hlList.length || mine)
      ? `<div class="highlights" data-highlights>
          ${mine ? `<a class="hl add" href="#/archive"><span class="hl-ring">${icon("plus")}</span><span class="hl-name">${t("new_highlight")}</span></a>` : ""}
          ${hlList.map(hlRow).join("")}
        </div>`
      : "";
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
          ${hlHtml}
          ${mine ? `<div class="row profile-tools">
            <a class="btn small cf-btn" href="#/close-friends">${icon("star")}${t("close_friends")}</a>
            <a class="btn small" href="#/archive">${icon("archive")}${t("archive")}</a>
          </div>` : ""}
        </div>
      </section>
      <div class="tabs" role="tablist">
        <button class="tab on" type="button" data-tab="posts" role="tab">${icon("grid")}<span>${t("posts")}</span></button>
        <button class="tab" type="button" data-tab="reels" role="tab">${icon("reels")}<span>${t("reels")}</span></button>
      </div>
      <div class="grid" id="grid"></div>`, "wide");
    if (!page) return;
    $$("[data-hl]", page).forEach((b) => {
      b.onclick = async () => {
        try {
          const stories = await api.highlightStories(b.dataset.hl);
          if (!stories.length) { toast(t("highlight_empty"), "error"); return; }
          openStories([{ user: p, stories }], 0);
        } catch (e) { toast(e.message, "error"); }
      };
    });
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

  async function viewChannels(tk, channelId) {
    if (channelId) return viewChannel(tk, channelId);
    await api.publishDueChannelPosts().catch(() => {});
    const list = await api.channels();
    const row = (c) => `
      <div class="chan-row">
        <a class="chan-main" href="#/channels/${esc(c.id)}">
          <span class="gavatar">${icon("broadcast")}</span>
          <span class="user-meta"><strong>${esc(c.name)}</strong>
            <span class="muted small">@${esc(c.owner.username)} · ${t("subscribers_count", { n: c.subscribers })}</span>
            ${c.description ? `<span class="muted small">${esc(c.description)}</span>` : ""}</span>
        </a>
        ${c.isOwner
          ? `<span class="pill">${t("channel_admin")}</span>`
          : `<button class="btn ghost small" type="button" data-sub="${esc(c.id)}" data-on="${c.subscribed ? 1 : 0}">${c.subscribed ? t("unsubscribe") : t("subscribe")}</button>`}
      </div>`;
    const page = paint(tk, `
      <div class="channels-page">
        <header class="page-head"><h1 class="page-title">${t("channels")}</h1>
          <button class="btn primary small" type="button" data-new-channel>${icon("plus")}${t("new_channel")}</button></header>
        <p class="muted small">${t("channels_sub")}</p>
        <div class="card list" id="chanList">${list.length ? list.map(row).join("") : emptyState(t("channel_empty"), t("channel_empty_text"))}</div>
      </div>`, "narrow");
    if (!page) return;

    $$("[data-sub]", page).forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          if (btn.dataset.on === "1") await api.unsubscribeChannel(btn.dataset.sub);
          else await api.subscribeChannel(btn.dataset.sub);
          route();
        } catch (ex) { btn.disabled = false; toast(ex.message, "error"); }
      };
    });

    $("[data-new-channel]", page).onclick = async () => {
      const dlg = $("#listDialog");
      const data = await new Promise((resolve) => {
        let done = false;
        dlg.innerHTML = `
          <form class="dlg-form">
            <div class="dlg-head"><h2>${t("new_channel")}</h2>
              <button type="button" class="icon-btn" data-x aria-label="${t("close")}">${icon("close")}</button></div>
            <div class="dlg-body stack">
              <input class="input" name="name" maxlength="60" placeholder="${t("channel_name")}" aria-label="${t("channel_name")}">
              <input class="input" name="desc" maxlength="300" placeholder="${t("channel_desc_ph")}" aria-label="${t("channel_desc_ph")}">
              <div class="row"><button class="btn primary" type="submit">${t("create_channel")}</button></div>
            </div>
          </form>`;
        const finish = (v) => { if (done) return; done = true; dlg.close(); resolve(v); };
        dlg.onclose = () => finish(null);
        $("[data-x]", dlg).onclick = () => finish(null);
        $("form", dlg).onsubmit = (e) => {
          e.preventDefault();
          finish({ name: dlg.querySelector("input[name=name]").value.trim(), desc: dlg.querySelector("input[name=desc]").value.trim() });
        };
        dlg.showModal();
      });
      if (!data || !data.name) return;
      try {
        const c = await api.createChannel(data.name, data.desc);
        toast(t("channel_created"));
        go(`#/channels/${c.id}`);
      } catch (ex) { toast(ex.message, "error"); }
    };
  }

  async function viewChannel(tk, id) {
    const c = await api.channel(id);
    if (!c) { paint(tk, emptyState(t("channel_missing")), "narrow"); return; }
    await api.publishDueChannelPosts().catch(() => {});
    const posts = await api.channelPosts(id).catch(() => []);
    const canRead = c.isOwner || c.subscribed;
    api.markChannelNotificationsRead(id).catch(() => {});
    const authorOf = (p) => p.author || c.owner;
    const isScheduled = (p) => Boolean(p.publish_at) && new Date(p.publish_at).getTime() > Date.now();
    const postHtml = (p) => {
      const u = authorOf(p);
      const when = isScheduled(p)
        ? `${t("channel_scheduled")} · ${new Date(p.publish_at).toLocaleString()}`
        : timeAgo(p.created_at);
      return `<article class="chan-post" data-pid="${esc(p.id)}">
        <header class="row"><a class="user-chip" href="#/u/${encodeURIComponent(u.username)}">${avatar(u, "sm")}<strong>${esc(u.username)}</strong></a>
          <span class="muted small">· ${esc(when)}</span>
          ${c.isOwner && isScheduled(p) ? `<button class="icon-btn push" type="button" data-del-post="${esc(p.id)}" aria-label="${t("cancel_scheduled")}" title="${t("cancel_scheduled")}">${icon("trash")}</button>` : ""}</header>
        <p>${esc(p.body)}</p></article>`;
    };
    const page = paint(tk, `
      <section class="card channel-page">
        <header class="channel-head">
          <a class="icon-btn" href="#/channels" aria-label="${t("back")}">${icon("back")}</a>
          <span class="gavatar">${icon("broadcast")}</span>
          <div class="user-meta"><strong>${esc(c.name)}</strong>
            <span class="muted small">@${esc(c.owner.username)} · ${t("subscribers_count", { n: c.subscribers })}</span></div>
          ${c.isOwner
            ? `<span class="pill">${t("channel_admin")}</span>`
            : `<button class="btn ${c.subscribed ? "ghost" : "primary"} small" type="button" data-channel-sub data-on="${c.subscribed ? 1 : 0}">${c.subscribed ? t("unsubscribe") : t("subscribe")}</button>`}
        </header>
        ${c.description ? `<p class="muted small">${esc(c.description)}</p>` : ""}
        ${c.isOwner ? `<p class="muted small">${icon("broadcast")} ${t("channel_only_admin_note")}</p>` : ""}
        <div id="chanPosts" class="chan-feed">
          ${posts.length ? posts.map(postHtml).join("") : emptyState(t("channel_no_posts"), canRead ? t("channel_no_posts_text") : t("channel_join_to_read"))}
        </div>
        ${c.isOwner ? `<form class="chat-form" id="chanForm"><input name="body" maxlength="2000" placeholder="${t("channel_write_ph")}" autocomplete="off" aria-label="${t("publish")}"><input class="input schedule-input" type="datetime-local" name="publish" aria-label="${t("schedule_post")}" title="${t("schedule_post")}"><button class="btn primary small" type="submit">${t("publish")}</button></form>` : ""}
      </section>`, "narrow");
    if (!page) return;

    const sub = $("[data-channel-sub]", page);
    if (sub) sub.onclick = async () => {
      sub.disabled = true;
      try {
        if (sub.dataset.on === "1") await api.unsubscribeChannel(id);
        else await api.subscribeChannel(id);
        route();
      } catch (ex) { sub.disabled = false; toast(ex.message, "error"); }
    };

    const feed = $("#chanPosts", page);
    const form = $("#chanForm", page);
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      const input = form.elements.body;
      const body = input.value.trim();
      if (!body) return;
      const when = form.elements.publish ? form.elements.publish.value : "";
      try {
        const p = await api.postToChannel(id, body, when ? new Date(when).toISOString() : null);
        $("#chanPosts .empty", page)?.remove();
        feed.insertAdjacentHTML("beforeend", postHtml({ ...p, author: me }));
        input.value = "";
        if (form.elements.publish) form.elements.publish.value = "";
        toast(t(p.publish_at && new Date(p.publish_at).getTime() > Date.now() ? "channel_scheduled_ok" : "channel_published"));
      } catch (ex) { toast(ex.message, "error"); }
    };

    page.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-del-post]");
      if (!btn || !page.contains(btn)) return;
      btn.disabled = true;
      try {
        await api.deleteChannelPost(btn.dataset.delPost);
        page.querySelector(`[data-pid="${CSS.escape(btn.dataset.delPost)}"]`)?.remove();
        toast(t("cancel_scheduled"));
      } catch (ex) { btn.disabled = false; toast(ex.message, "error"); }
    });

    const unsubPosts = api.subscribeChannelPosts(id, (p) => {
      if (!feed || feed.querySelector(`[data-pid="${CSS.escape(p.id)}"]`)) return;
      $("#chanPosts .empty", page)?.remove();
      feed.insertAdjacentHTML("beforeend", postHtml(p));
    });
    return () => { if (unsubPosts) unsubPosts(); };
  }

  async function viewNotifications(tk) {
    const list = await api.notifications();
    const text = {
      follow: t("n_follow"), like: t("n_like"), comment: t("n_comment"),
      message: t("n_message"), group_message: t("n_group_message"),
      group_added: t("n_group_added"), group_call: t("n_group_call"),
      channel_post: t("n_channel_post"), direct_call: t("n_direct_call"),
      story_reaction: t("n_story_reaction"),
    };
    const isGroup = (n) => n.type === "group_message" || n.type === "group_added" || n.type === "group_call";
    const hrefOf = (n) => {
      if (n.type === "message" || n.type === "direct_call") return `#/messages/${encodeURIComponent(n.actor.id)}`;
      if (isGroup(n) && n.conversation_id) return `#/messages/g/${encodeURIComponent(n.conversation_id)}`;
      if (n.type === "channel_post" && n.channel_id) return `#/channels/${encodeURIComponent(n.channel_id)}`;
      if (n.post_id) return `#/p/${esc(n.post_id)}`;
      return `#/u/${encodeURIComponent(n.actor.username)}`;
    };
    const canReply = (n) => n.type === "message" || (n.type === "group_message" && Boolean(n.conversation_id));
    const page = paint(tk, `
      <h1 class="page-title">${t("nav_notifications")}</h1>
      ${list.length ? `<div class="card list">${list.map((n) => {
        const where = isGroup(n)
          ? `<strong>${esc(n.conversation ? n.conversation.title : t("a_group"))}</strong> `
          : n.type === "channel_post"
            ? `<strong>${esc(n.channel ? n.channel.name : t("a_channel"))}</strong> `
            : "";
        const item = `<a class="notif ${n.read ? "" : "unread"}" href="${hrefOf(n)}">${avatar(n.actor, "md")}
          <span><strong>${esc(n.actor.username)}</strong> ${text[n.type] || ""} ${where}<span class="muted small">${timeAgo(n.created_at)}</span></span>
          ${n.read ? "" : '<i class="dot"></i>'}</a>`;
        if (!canReply(n)) return `<div class="notif-item">${item}</div>`;
        return `<div class="notif-item" data-nid="${esc(n.id)}">${item}
          <button class="notif-reply" type="button" data-reply="${esc(n.id)}" aria-expanded="false">${icon("comment")}<span>${t("notif_reply")}</span></button>
          <form class="notif-compose" data-nform="${esc(n.id)}" hidden>
            <input name="body" maxlength="2000" placeholder="${t("notif_reply_ph")}" autocomplete="off" aria-label="${t("notif_reply")}">
            <button class="btn primary small" type="submit">${t("send")}</button>
          </form></div>`;
      }).join("")}</div>` : emptyState(t("no_notifications"), t("no_notifications_text"))}`, "narrow");
    if (!page) return;

    $$("[data-reply]", page).forEach((btn) => {
      btn.onclick = () => {
        const form = page.querySelector(`[data-nform="${CSS.escape(btn.dataset.reply)}"]`);
        if (!form) return;
        form.hidden = !form.hidden;
        btn.setAttribute("aria-expanded", form.hidden ? "false" : "true");
        if (!form.hidden) form.elements.body.focus();
      };
    });

    $$("[data-nform]", page).forEach((form) => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const body = form.elements.body.value.trim();
        if (!body) return;
        const n = list.find((x) => x.id === form.dataset.nform);
        if (!n) return;
        try {
          if (n.type === "message") await api.sendMessage(n.actor.id, body);
          else await api.sendGroupMessage(n.conversation_id, body);
          await api.markNotificationRead(n.id);
          form.reset();
          form.hidden = true;
          page.querySelector(`[data-reply="${CSS.escape(n.id)}"]`)?.setAttribute("aria-expanded", "false");
          toast(t("notif_reply_sent"));
          refreshBadges();
        } catch (ex) { toast(ex.message, "error"); }
      };
    });

    if (list.some((n) => !n.read)) {
      api.markNotificationsRead().then(refreshBadges).catch(() => {});
    }
  }

  async function viewInbox(tk, otherId, groupId) {
    let notesUnavailable = false;
    const [convs, groups, following, loadedNotes] = await Promise.all([
      api.conversations(),
      api.groupConversations(),
      api.listFollows(me.id, "following").catch(() => []),
      api.notes().catch(() => { notesUnavailable = true; return []; }),
    ]);
    let notes = loadedNotes;
    let other = null;
    let msgs = [];
    let group = null;
    let gmsgs = [];
    let activeGroupCall = null;
    let unsubGroupCalls = () => {};
    if (groupId) {
      group = await api.group(groupId);
      if (group) {
        [gmsgs, activeGroupCall] = await Promise.all([
          api.groupMessages(groupId),
          api.activeGroupCall(groupId).catch(() => null),
        ]);
        api.markGroupRead(groupId).then(refreshBadges).catch(() => {});
        api.markGroupNotificationsRead(groupId).catch(() => {});
      }
    } else if (otherId) {
      if (otherId === me.id) { go("#/messages"); return; }
      other = await api.getProfile(otherId);
      if (other) {
        msgs = await api.messages(otherId);
        api.markRead(otherId).then(refreshBadges).catch(() => {});
        api.markMessageNotificationsRead(otherId).catch(() => {});
      }
    }
    const hasChat = Boolean(group) || Boolean(other) || Boolean(otherId);
    let onlineIds = new Set([me.id]);

    const msgHtml = (m) => {
      const mine = m.sender_id === me.id;
      const body = m.body ? `<span class="tr-text">${esc(m.body)}</span>` : "";
      return `<div data-mid="${esc(m.id)}" class="msg ${mine ? "out" : "in"}" data-tr-scope>${body}${attachHtml(m)}<time>${timeAgo(m.created_at)}${m.edited_at ? ` · ${t("edited")}` : ""}${mine ? "" : ` · ${trButton()}`}</time>${mine ? `<div class="msg-actions">${m.body ? `<button type="button" data-edit-msg="${esc(m.id)}" aria-label="${t("edit_message")}" title="${t("edit_message")}">${icon("pen")}</button>` : ""}<button type="button" data-delete-msg="${esc(m.id)}" aria-label="${t("delete_message")}" title="${t("delete_message")}">${icon("trash")}</button></div>` : ""}</div>`;
    };
    const memberById = new Map((group ? group.members : []).map((u) => [u.id, u]));
    const senderOf = (m) => m.sender || memberById.get(m.sender_id) || { id: m.sender_id, username: t("someone"), avatar_url: "" };
    const gMsgHtml = (m) => {
      const mine = m.sender_id === me.id;
      const who = senderOf(m);
      const body = m.body ? `<span class="tr-text">${esc(m.body)}</span>` : "";
      return `<div data-mid="${esc(m.id)}" class="msg gmsg ${mine ? "out" : "in"}" data-tr-scope>
        ${mine ? "" : `<span class="msg-who">${esc(who.username)}</span>`}
        ${body}${attachHtml(m)}
        <time>${timeAgo(m.created_at)}${m.edited_at ? ` · ${t("edited")}` : ""}${mine ? "" : ` · ${trButton()}`}</time>
        ${mine ? `<div class="msg-actions">${m.body ? `<button type="button" data-edit-msg="${esc(m.id)}" aria-label="${t("edit_message")}" title="${t("edit_message")}">${icon("pen")}</button>` : ""}<button type="button" data-delete-msg="${esc(m.id)}" aria-label="${t("delete_message")}" title="${t("delete_message")}">${icon("trash")}</button></div>` : ""}</div>`;
    };
    const previewText = (m) => {
      if (!m) return "";
      if (m.body) return m.body;
      return m.attachment_path ? attachLabel(m.attachment_type) : "";
    };
    const convHtml = (c) => `
      <a class="conv ${other && c.other.id === other.id ? "active" : ""}" href="#/messages/${encodeURIComponent(c.other.id)}">
        <span class="presence-avatar">${avatar(c.other, "md")}${onlineIds.has(c.other.id) ? `<i class="presence-dot" title="${t("active_now")}"></i>` : ""}</span>
        <span class="user-meta"><strong>${esc(c.other.username)}</strong>
          <span class="muted small">${onlineIds.has(c.other.id) ? `<i class="presence-label">${t("active_now")}</i> · ` : ""}${c.last.sender_id === me.id ? `${t("you")}: ` : ""}${esc(trunc(previewText(c.last), 38))} · ${timeAgo(c.last.created_at)}</span></span>
        ${c.unread && !(other && c.other.id === other.id) ? '<i class="dot"></i>' : ""}
      </a>`;
    const gConvHtml = (g) => {
      const active = Boolean(group && g.id === group.id);
      const last = g.last;
      return `
      <a class="conv ${active ? "active" : ""}" href="#/messages/g/${encodeURIComponent(g.id)}">
        <span class="gavatar">${g.avatar_url ? `<img src="${esc(g.avatar_url)}" alt="">` : icon("users")}</span>
        <span class="user-meta"><strong>${esc(g.title)}</strong>
          <span class="muted small">${last ? `${last.sender_id === me.id ? `${t("you")}: ` : ""}${esc(trunc(previewText(last), 34))} · ${timeAgo(last.created_at)}` : t("group_member_count", { n: g.members })}</span></span>
        ${g.unread && !active ? `<i class="unread-n">${g.unread > 9 ? "9+" : g.unread}</i>` : ""}
      </a>`;
    };
    const groupListHtml = (rows) => rows.length ? `<p class="side-label">${t("groups")}</p>${rows.map(gConvHtml).join("")}` : "";
    const renderNotes = (rows) => rows.length
      ? rows.map((note) => {
        const owner = note.user_id === me.id;
        const profile = note.profile || (owner ? me : {});
        return `<div class="note-card ${owner ? "mine" : ""}">
          <span class="presence-avatar">${avatar(profile, "sm")}${onlineIds.has(note.user_id) ? '<i class="presence-dot"></i>' : ""}</span>
          <span class="note-bubble">${esc(note.body)}</span>
          ${note.music ? `<button type="button" class="note-music" data-note-play="${esc(note.user_id)}" aria-label="${esc(t("music"))}: ${esc(note.music.title || "")}">${musicChipInner(note.music)}</button>` : ""}
          <strong class="small">${owner ? t("you") : esc(profile.username || t("someone"))}</strong>
          ${owner ? `<button type="button" class="note-edit" data-note-edit>${icon("pen")}</button>` : ""}
        </div>`;
      }).join("")
      : `<p class="muted small">${t(notesUnavailable ? "notes_setup" : "notes_empty")}</p>`;

    const attachUi = api.mode === "supabase"
      ? `<button type="button" class="icon-btn" data-attach aria-label="${t("attach")}" title="${t("attach")}">${icon("clip")}</button>
         <input type="file" hidden data-attachfile accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip,.rar,.7z">
         <span class="attach-chip" data-attachchip hidden></span>
         <button type="button" class="icon-btn" data-voice aria-label="${t("voice_note")}" title="${t("voice_note")}">${icon("mic")}</button>`
      : "";
    const chatTools = `<button type="button" class="icon-btn" data-emoji-toggle aria-label="${t("emoji")}" title="${t("emoji")}">${icon("sticker")}</button>
      <div class="chat-emoji-picker" data-chat-emojis hidden>${CHAT_EMOJIS.map((emoji) => `<button type="button" data-chat-emoji="${esc(emoji)}" aria-label="${esc(emoji)}">${emoji}</button>`).join("")}</div>`;
    const groupPane = group ? `
      <header class="chat-head">
        <a class="icon-btn back" href="#/messages" aria-label="${t("back")}">${icon("back")}</a>
        <span class="gavatar sm">${group.avatar_url ? `<img src="${esc(group.avatar_url)}" alt="">` : icon("users")}</span>
        <div class="chat-head-meta"><strong>${esc(group.title)}</strong>
          <span class="muted small" id="gCount">${t("group_member_count", { n: group.members.length })}</span></div>
        <div class="chat-head-actions">
          <button type="button" class="icon-btn" data-gcall aria-label="${t("call_group")}" title="${t("call_group")}">${icon("phone")}</button>
          <button type="button" class="icon-btn" data-gmembers aria-label="${t("members")}" title="${t("members")}" aria-expanded="false">${icon("users")}</button>
          ${group.myRole === "owner" ? `<button type="button" class="icon-btn" data-gphoto-btn aria-label="${t("group_photo")}" title="${t("group_photo")}">${icon("camera")}</button>
          <input type="file" accept="image/*" hidden data-gphoto>
          <button type="button" class="icon-btn" data-grename aria-label="${t("rename_group")}" title="${t("rename_group")}">${icon("pen")}</button>
          <button type="button" class="icon-btn danger" data-gdelete aria-label="${t("delete_group")}" title="${t("delete_group")}">${icon("trash")}</button>` : ""}
          <button type="button" class="icon-btn" data-gleave aria-label="${t("leave_group")}" title="${t("leave_group")}">${icon("logout")}</button>
        </div>
      </header>
      <div class="gmembers" id="gMembers" hidden></div>
      ${activeGroupCall ? `<div class="active-call-banner"><span>${t("group_call_active")}</span><button type="button" class="btn primary small" data-join-gcall>${t("join_call")}</button></div>` : ""}
      <div class="chat-log" id="chatLog">${gmsgs.length ? gmsgs.map(gMsgHtml).join("") : `<p class="muted center pad" id="noMsgs">${t("group_empty_text")}</p>`}</div>
      <form class="chat-form" id="chatForm">${chatTools}${attachUi}<input name="body" maxlength="2000" placeholder="${t("group_write_ph")}" autocomplete="off" aria-label="${t("message")}"><button class="btn primary small" type="submit">${t("send")}</button></form>`
      : null;

    const page = paint(tk, `
      <div class="inbox card ${hasChat ? "has-chat" : ""}">
        <section class="conv-pane">
          <h1 class="pane-title">${t("nav_messages")}</h1>
          <div class="conv-tools">
            <button class="btn primary small" type="button" id="newGroup">${icon("users")}${t("new_group")}</button>
            <section class="notes-board">
              <header><strong>${t("notes")}</strong><button type="button" class="btn ghost small" data-note-create>${notes.some((n) => n.user_id === me.id) ? t("edit_note") : t("add_note")}</button></header>
              <div class="notes-list" id="notesList">${renderNotes(notes)}</div>
              ${notes.some((n) => n.user_id === me.id) ? `<button type="button" class="link small" data-note-delete>${t("delete_note")}</button>` : ""}
            </section>
          </div>
          <label class="search-box small">${icon("search")}<input id="newChat" type="search" placeholder="${t("who_to_write")}" autocomplete="off" aria-label="${t("search_person")}"></label>
          <div id="newChatResults" class="list"></div>
          <div class="list" id="convList">
            <div id="groupList">${groupListHtml(groups)}</div>
            <div id="dmList">${convs.length ? convs.map(convHtml).join("") : `<p class="muted pad">${t("no_conversations")}</p>`}</div>
          </div>
        </section>
        <section class="chat-pane">
          ${groupPane || (group
            ? emptyState(t("e_group_gone"))
            : other ? `
            <header class="chat-head">
              <a class="icon-btn back" href="#/messages" aria-label="${t("back")}">${icon("back")}</a>
              <a class="user-chip" href="#/u/${encodeURIComponent(other.username)}">${avatar(other, "sm")}<strong>${esc(other.username)}</strong></a>
              <div class="chat-head-actions">
                <span class="peer-presence ${onlineIds.has(other.id) ? "on" : ""}" data-peer-presence>${onlineIds.has(other.id) ? t("active_now") : t("inactive")}</span>
                <button type="button" class="icon-btn" data-dcall aria-label="${t("call_user")}" title="${t("call_user")}">${icon("phone")}</button>
              </div>
            </header>
            <div class="chat-log" id="chatLog">${msgs.length ? msgs.map(msgHtml).join("") : `<p class="muted center pad" id="noMsgs">${esc(t("first_message", { u: other.username }))}</p>`}</div>
            <form class="chat-form" id="chatForm">${chatTools}${attachUi}<input name="body" maxlength="2000" placeholder="${t("write_message_ph")}" autocomplete="off" aria-label="${t("message")}"><button class="btn primary small" type="submit">${t("send")}</button></form>`
              : otherId
                ? emptyState(t("account_missing"))
                : `<div class="chat-empty">${icon("send", "big")}<h2>${t("your_messages")}</h2><p class="muted">${t("your_messages_text")}</p></div>`)}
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
        const [list, gl] = await Promise.all([api.conversations(), api.groupConversations()]);
        const dm = $("#dmList", page);
        if (dm) dm.innerHTML = list.length ? list.map(convHtml).join("") : `<p class="muted pad">${t("no_conversations")}</p>`;
        const gb = $("#groupList", page);
        if (gb) gb.innerHTML = groupListHtml(gl);
      } catch (e) { /* se actualiza en la próxima visita */ }
    };

    const paintNotes = (rows) => {
      notes = rows;
      const box = $("#notesList", page);
      if (box) box.innerHTML = renderNotes(notes);
      const create = $("[data-note-create]", page);
      if (create) create.textContent = notes.some((n) => n.user_id === me.id) ? t("edit_note") : t("add_note");
      const board = $(".notes-board", page);
      const oldDelete = $("[data-note-delete]", page);
      if (notes.some((n) => n.user_id === me.id) && !oldDelete) {
        board.insertAdjacentHTML("beforeend", `<button type="button" class="link small" data-note-delete>${t("delete_note")}</button>`);
      } else if (!notes.some((n) => n.user_id === me.id) && oldDelete) oldDelete.remove();
    };
    const editMyNote = async () => {
      const mine = notes.find((n) => n.user_id === me.id);
      const result = await openNoteEditor(mine);
      if (!result) return;
      try { await api.saveNote(result.body, result.music || null); notesUnavailable = false; paintNotes(await api.notes()); }
      catch (error) { toast(error.message, "error"); }
    };
    $("[data-note-create]", page).onclick = editMyNote;
    $(".notes-board", page)?.addEventListener("click", async (event) => {
      if (event.target.closest("[data-note-play]")) {
        const uid = event.target.closest("[data-note-play]").getAttribute("data-note-play");
        const track = (notes.find((n) => n.user_id === uid) || {}).music;
        if (!track) return;
        const preview = musicPreviewUrl(track);
        const external = musicOpenUrl(track);
        if (preview) playNotePreview(preview);
        else if (external) window.open(external, "_blank", "noopener");
        else toast(t("music_source_error"), "error");
      } else if (event.target.closest("[data-note-edit]")) {
        await editMyNote();
      } else if (event.target.closest("[data-note-delete]")) {
        if (!confirm(t("confirm_delete_note"))) return;
        try { await api.deleteNote(); paintNotes(await api.notes()); }
        catch (error) { toast(error.message, "error"); }
      }
    });

    const updatePresence = (ids) => {
      onlineIds = ids;
      refreshConvs();
      const peerStatus = $("[data-peer-presence]", page);
      if (peerStatus && other) {
        const active = onlineIds.has(other.id);
        peerStatus.textContent = t(active ? "active_now" : "inactive");
        peerStatus.classList.toggle("on", active);
      }
      paintNotes(notes);
    };
    const unsubPresence = api.subscribePresence(updatePresence);
    const unsubNotes = api.subscribeNotes(() => {
      api.notes().then((rows) => { notesUnavailable = false; paintNotes(rows); })
        .catch((error) => toast(error.message, "error"));
    });

    // ---------------------------------------------------------- crear grupo
    const peopleList = (rows) => rows.filter((u) => u.id !== me.id);

    const pickerDialog = ({ title, onPick, isPicked, footer }) => {
      const dlg = $("#listDialog");
      dlg.innerHTML = `
        <div class="dlg-head"><h2>${esc(title)}</h2>
          <button type="button" class="icon-btn" data-x aria-label="${t("close")}">${icon("close")}</button></div>
        <div class="dlg-body stack">
          <label class="search-box small">${icon("search")}<input type="search" id="pickQ" placeholder="${t("search_person")}" autocomplete="off" aria-label="${t("search_person")}"></label>
          <div id="pickRes" class="list"></div>
          ${footer || ""}
        </div>`;
      $("[data-x]", dlg).onclick = () => dlg.close();
      const box = $("#pickRes", dlg);
      const draw = (rows) => {
        const list = peopleList(rows);
        if (!list.length) { box.innerHTML = `<p class="muted pad">${t("no_results")}</p>`; return; }
        box.innerHTML = list.map((u) => `
          <button class="user-row pick" type="button" data-pick="${esc(u.id)}" aria-pressed="${isPicked(u.id) ? "true" : "false"}">
            ${avatar(u, "md")}
            <span class="user-meta"><strong>${esc(u.username)}</strong>${u.full_name ? `<span class="muted small">${esc(u.full_name)}</span>` : ""}</span>
            <span class="pick-mark">${icon("check")}</span>
          </button>`).join("");
        $$("[data-pick]", box).forEach((b) => {
          b.onclick = () => onPick(list.find((u) => u.id === b.dataset.pick), b);
        });
      };
      let tq = null;
      $("#pickQ", dlg).addEventListener("input", (e) => {
        clearTimeout(tq);
        const q = e.target.value.trim();
        tq = setTimeout(async () => {
          try { draw(q ? await api.searchProfiles(q) : following); }
          catch (err) { box.innerHTML = `<p class="form-error">${esc(err.message)}</p>`; }
        }, 220);
      });
      draw(following);
      dlg.showModal();
      setTimeout(() => $("#pickQ", dlg)?.focus(), 40);
      return dlg;
    };

    const openNewGroup = () => {
      const chosen = new Map();
      const dlg = $("#listDialog");
      dlg.innerHTML = `
        <div class="dlg-head"><h2>${t("new_group")}</h2>
          <button type="button" class="icon-btn" data-x aria-label="${t("close")}">${icon("close")}</button></div>
        <div class="dlg-body stack">
          <input class="input" name="title" maxlength="80" placeholder="${t("group_title_ph")}" aria-label="${t("group_title_ph")}">
          <p class="muted small">${t("group_pick_members")}</p>
          <label class="search-box small">${icon("search")}<input type="search" id="pickQ" placeholder="${t("search_person")}" autocomplete="off" aria-label="${t("search_person")}"></label>
          <div id="pickRes" class="list"></div>
          <div class="row"><button class="btn primary" type="button" data-gcreate>${t("create_group")}</button></div>
        </div>`;
      $("[data-x]", dlg).onclick = () => dlg.close();
      const box = $("#pickRes", dlg);
      const draw = (rows) => {
        const list = peopleList(rows);
        if (!list.length) { box.innerHTML = `<p class="muted pad">${t("no_results")}</p>`; return; }
        box.innerHTML = list.map((u) => `
          <button class="user-row pick" type="button" data-pick="${esc(u.id)}" aria-pressed="${chosen.has(u.id) ? "true" : "false"}">
            ${avatar(u, "md")}
            <span class="user-meta"><strong>${esc(u.username)}</strong>${u.full_name ? `<span class="muted small">${esc(u.full_name)}</span>` : ""}</span>
            <span class="pick-mark">${icon("check")}</span>
          </button>`).join("");
        $$("[data-pick]", box).forEach((b) => {
          b.onclick = () => {
            const id = b.dataset.pick;
            const u = list.find((x) => x.id === id);
            if (chosen.has(id)) chosen.delete(id);
            else if (u) chosen.set(id, u);
            b.setAttribute("aria-pressed", chosen.has(id) ? "true" : "false");
          };
        });
      };
      let tq = null;
      $("#pickQ", dlg).addEventListener("input", (e) => {
        clearTimeout(tq);
        const q = e.target.value.trim();
        tq = setTimeout(async () => {
          try { draw(q ? await api.searchProfiles(q) : following); }
          catch (err) { box.innerHTML = `<p class="form-error">${esc(err.message)}</p>`; }
        }, 220);
      });
      $("[data-gcreate]", dlg).onclick = async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const conv = await api.createGroup($("[name=title]", dlg).value, [...chosen.keys()]);
          dlg.close();
          toast(t("group_created"));
          go(`#/messages/g/${encodeURIComponent(conv.id)}`);
        } catch (ex) { toast(ex.message, "error"); btn.disabled = false; }
      };
      draw(following);
      dlg.showModal();
      setTimeout(() => $("[name=title]", dlg)?.focus(), 40);
    };
    $("#newGroup", page).onclick = openNewGroup;

    // ---------------------------------------------------------- panel del grupo
    const drawMembers = () => {
      const box = $("#gMembers", page);
      if (!box || !group) return;
      box.innerHTML = `
        <div class="gmembers-photo">
          <span class="gavatar lg">${group.avatar_url ? `<img src="${esc(group.avatar_url)}" alt="">` : icon("users")}</span>
          <div class="stack">
            <strong>${esc(group.title)}</strong>
            ${group.myRole === "owner" ? `<button class="btn ghost small" type="button" data-gphoto-panel>${icon("camera")}${t("group_photo")}</button>` : ""}
          </div>
        </div>
        <div class="gmembers-head">
          <strong>${t("members")} · ${group.members.length}</strong>
          ${group.myRole === "owner" ? `<button class="btn ghost small" type="button" data-gadd>${icon("plus")}${t("add_members")}</button>` : ""}
        </div>
        <div class="list">
          ${group.members.map((u) => `
            <div class="user-row">
              ${avatar(u, "md")}
              <span class="user-meta"><strong>${esc(u.username)}</strong>${u.role === "owner" ? `<span class="muted small">${t("group_owner")}</span>` : ""}</span>
              ${group.myRole === "owner" && u.role !== "owner" ? `<button class="icon-btn" type="button" data-gremove="${esc(u.id)}" data-name="${esc(u.username)}" aria-label="${t("remove_member")}" title="${t("remove_member")}">${icon("close")}</button>` : ""}
            </div>`).join("")}
        </div>`;
      const count = $("#gCount", page);
      if (count) count.textContent = t("group_member_count", { n: group.members.length });
      const add = $("[data-gadd]", box);
      if (add) add.onclick = openAddMembers;
      const photoInPanel = $("[data-gphoto-panel]", box);
      if (photoInPanel) photoInPanel.onclick = () => $("[data-gphoto]", page)?.click();
      $$("[data-gremove]", box).forEach((b) => {
        b.onclick = async () => {
          if (!confirm(t("confirm_remove_member", { u: b.dataset.name }))) return;
          try {
            await api.removeGroupMember(group.id, b.dataset.gremove);
            toast(t("member_removed"));
            go(location.hash);
          } catch (ex) { toast(ex.message, "error"); }
        };
      });
    };

    const openAddMembers = () => {
      const dlg = pickerDialog({
        title: t("add_members"),
        isPicked: (id) => group.members.some((u) => u.id === id),
        onPick: async (u, btn) => {
          if (!u || group.members.some((x) => x.id === u.id)) return;
          btn.disabled = true;
          try {
            await api.addGroupMembers(group.id, [u.id]);
            group.members.push({ ...u, role: "member" });
            btn.setAttribute("aria-pressed", "true");
            toast(t("member_added"));
            drawMembers();
          } catch (ex) { toast(ex.message, "error"); btn.disabled = false; }
        },
      });
    };

    if (group) {
      drawMembers();
      const panel = $("#gMembers", page);
      $("[data-gmembers]", page).onclick = (e) => {
        panel.hidden = !panel.hidden;
        e.currentTarget.setAttribute("aria-expanded", panel.hidden ? "false" : "true");
      };
      const rename = $("[data-grename]", page);
      if (rename) rename.onclick = async () => {
        const title = await askText(t("rename_group"), group.title, t("group_title_ph"));
        if (!title || title === group.title) return;
        try { await api.renameGroup(group.id, title); toast(t("group_renamed")); go(location.hash); }
        catch (ex) { toast(ex.message, "error"); }
      };
      const photoBtn = $("[data-gphoto-btn]", page);
      const photoInput = $("[data-gphoto]", page);
      if (photoBtn && photoInput) {
        photoBtn.onclick = () => photoInput.click();
        photoInput.onchange = async () => {
          const file = photoInput.files && photoInput.files[0];
          photoInput.value = "";
          if (!file) return;
          if (!/^image\//.test(file.type || "")) { toast(t("e_only_media"), "error"); return; }
          try {
            await api.updateGroupPhoto(group.id, file);
            toast(t("group_photo_changed"));
            go(location.hash);
          } catch (ex) { toast(t("group_photo_error"), "error"); }
        };
      }
      const del = $("[data-gdelete]", page);
      if (del) del.onclick = async () => {
        if (!confirm(t("confirm_delete_group"))) return;
        try { await api.deleteGroup(group.id); toast(t("group_deleted")); go("#/messages"); }
        catch (ex) { toast(ex.message, "error"); }
      };
      $("[data-gcall]", page).onclick = () => {
        NexaCall.start({ api, me, group, t, toast, onEnd: refreshBadges });
      };
      const bindJoinCall = () => {
        $("[data-join-gcall]", page)?.addEventListener("click", () => {
          NexaCall.start({ api, me, group, t, toast, onEnd: refreshBadges });
        });
      };
      bindJoinCall();
      unsubGroupCalls = api.subscribeGroupCalls(group.id, async () => {
        const active = await api.activeGroupCall(group.id).catch(() => null);
        const banner = $(".active-call-banner", page);
        if (active && !banner) {
          $("#chatLog", page)?.insertAdjacentHTML("beforebegin", `<div class="active-call-banner"><span>${t("group_call_active")}</span><button type="button" class="btn primary small" data-join-gcall>${t("join_call")}</button></div>`);
          bindJoinCall();
        } else if (!active && banner) banner.remove();
      });
    }
    const dcall = $("[data-dcall]", page);
    if (dcall && other) {
      dcall.onclick = () => {
        NexaDirectCall.start({ api, me, peer: other, t, toast, onEnd: refreshBadges });
      };
    }
    if (group) {
      $("[data-gleave]", page).onclick = async () => {
        if (!confirm(t("confirm_leave_group"))) return;
        try { await api.leaveGroup(group.id); toast(t("left_group")); go("#/messages"); }
        catch (ex) { toast(ex.message, "error"); }
      };
    }

    // ---------------------------------------------------------- envío y tiempo real
    const log = $("#chatLog", page);
    const scrollDown = () => { if (log) log.scrollTop = log.scrollHeight; };
    scrollDown();
    hydrateFiles(log);
    const messageCache = new Map([...msgs, ...gmsgs].map((message) => [message.id, message]));
    const append = (m, render) => {
      if (!log || $(`[data-mid="${CSS.escape(m.id)}"]`, log)) return;
      messageCache.set(m.id, m);
      $("#noMsgs", page)?.remove();
      log.insertAdjacentHTML("beforeend", render(m));
      hydrateFiles(log);
      scrollDown();
    };
    if (log) log.addEventListener("click", async (event) => {
      const edit = event.target.closest("[data-edit-msg]");
      const remove = event.target.closest("[data-delete-msg]");
      const messageId = (edit || remove)?.dataset[edit ? "editMsg" : "deleteMsg"];
      if (!messageId) return;
      const message = messageCache.get(messageId);
      if (!message) return;
      if (edit) {
        const body = await askMessageText(t("edit_message"), message.body || "");
        if (body === null || body === message.body) return;
        try {
          const updated = await api.editMessage(messageId, body);
          const merged = { ...message, ...updated, sender: message.sender };
          messageCache.set(messageId, merged);
          const row = $(`[data-mid="${CSS.escape(messageId)}"]`, log);
          if (row) row.outerHTML = group ? gMsgHtml(merged) : msgHtml(merged);
        } catch (error) { toast(error.message, "error"); }
      } else {
        if (!confirm(t("confirm_delete_message"))) return;
        try {
          await api.deleteMessage(messageId);
          messageCache.delete(messageId);
          $(`[data-mid="${CSS.escape(messageId)}"]`, log)?.remove();
        } catch (error) { toast(error.message, "error"); }
      }
    });

    const form = $("#chatForm", page);
    let stopVoiceRecording = () => {};
    if (form) {
      const fileInput = $("[data-attachfile]", form);
      const chip = $("[data-attachchip]", form);
      let pendingFile = null;
      const paintChip = () => {
        if (!chip) return;
        chip.hidden = !pendingFile;
        chip.innerHTML = pendingFile
          ? `${icon("file")}<span>${esc(pendingFile.name)}</span><button type="button" class="icon-btn" data-attachdel aria-label="${t("close")}">${icon("close")}</button>`
          : "";
      };
      const clearFile = () => {
        pendingFile = null;
        if (fileInput) fileInput.value = "";
        paintChip();
      };
      const attachBtn = $("[data-attach]", form);
      if (attachBtn && fileInput) {
        attachBtn.onclick = () => fileInput.click();
        fileInput.onchange = () => {
          const f = fileInput.files && fileInput.files[0];
          if (!f) return;
          if (f.size > 25 * 1024 * 1024) { toast(t("e_file_big", { mb: 25 }), "error"); fileInput.value = ""; return; }
          pendingFile = f;
          paintChip();
        };
      }
      if (chip) {
        chip.addEventListener("click", (e) => {
          if (!e.target.closest("[data-attachdel]")) return;
          clearFile();
        });
      }

      const emojiToggle = $("[data-emoji-toggle]", form);
      const emojiPicker = $("[data-chat-emojis]", form);
      if (emojiToggle && emojiPicker) {
        emojiToggle.onclick = () => { emojiPicker.hidden = !emojiPicker.hidden; };
        $$("[data-chat-emoji]", emojiPicker).forEach((button) => {
          button.onclick = () => {
            const start = form.elements.body.selectionStart;
            const end = form.elements.body.selectionEnd;
            form.elements.body.setRangeText(button.dataset.chatEmoji, start, end, "end");
            form.elements.body.focus();
            emojiPicker.hidden = true;
          };
        });
      }

      const voiceBtn = $("[data-voice]", form);
      if (voiceBtn) {
        let recorder = null;
        let recordingStream = null;
        let recordingParts = [];
        voiceBtn.onclick = async () => {
          if (recorder && recorder.state === "recording") {
            recorder.stop();
            voiceBtn.classList.remove("recording");
            voiceBtn.setAttribute("aria-label", t("voice_note"));
            voiceBtn.title = t("voice_note");
            return;
          }
          if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
            toast(t("voice_unavailable"), "error");
            return;
          }
          try {
            recordingStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            recordingParts = [];
            const mimeType = typeof MediaRecorder.isTypeSupported === "function"
              ? ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"]
                .find((type) => MediaRecorder.isTypeSupported(type))
              : "";
            recorder = new MediaRecorder(recordingStream, mimeType ? { mimeType } : undefined);
            recorder.ondataavailable = (event) => {
              if (event.data.size) recordingParts.push(event.data);
            };
            recorder.onstop = () => {
              recordingStream?.getTracks().forEach((track) => track.stop());
              recordingStream = null;
              if (!recordingParts.length) return;
              const blob = new Blob(recordingParts, { type: recorder.mimeType || "audio/webm" });
              const ext = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
              pendingFile = new File([blob], `voice-note.${ext}`, { type: blob.type });
              paintChip();
            };
            recorder.start();
            stopVoiceRecording = () => {
              if (recorder?.state === "recording") recorder.stop();
              else {
                recordingStream?.getTracks().forEach((track) => track.stop());
                recordingStream = null;
              }
            };
            voiceBtn.classList.add("recording");
            voiceBtn.setAttribute("aria-label", t("stop_recording"));
            voiceBtn.title = t("stop_recording");
          } catch (error) {
            recordingStream?.getTracks().forEach((track) => track.stop());
            recordingStream = null;
            toast(error.message || t("voice_unavailable"), "error");
          }
        };
      }

      form.elements.body.focus();
      form.onsubmit = async (e) => {
        e.preventDefault();
        const input = form.elements.body;
        const body = input.value.trim();
        if (!body && !pendingFile) return;
        const btn = $("[type=submit]", form);
        if (btn) btn.disabled = true;
        try {
          let attach = null;
          if (pendingFile) {
            attach = await api.uploadChatFile(pendingFile, group ? { conversationId: group.id } : { peerId: other.id });
          }
          if (group) {
            const m = await api.sendGroupMessage(group.id, body, attach);
            append({ ...m, sender: me }, gMsgHtml);
          } else {
            append(await api.sendMessage(other.id, body, attach), msgHtml);
          }
          input.value = "";
          clearFile();
          refreshConvs();
        } catch (ex) { toast(ex.message, "error"); }
        finally { if (btn) btn.disabled = false; }
      };
    }

    const applyRealtimeMessage = (event, render, inCurrentChat) => {
      const m = event.message;
      if (event.eventType === "DELETE") {
        const id = event.old?.id;
        if (id && log && inCurrentChat) {
          messageCache.delete(id);
          $(`[data-mid="${CSS.escape(id)}"]`, log)?.remove();
        }
        return;
      }
      if (!m?.id) return;
      if (event.eventType === "UPDATE") {
        if (log && inCurrentChat) {
          const previous = messageCache.get(m.id) || {};
          const merged = { ...previous, ...m };
          messageCache.set(m.id, merged);
          const row = $(`[data-mid="${CSS.escape(m.id)}"]`, log);
          if (row) row.outerHTML = render(merged);
        }
        return;
      }
      if (inCurrentChat) append(m, render);
      else {
        toast(t("new_message"));
        refreshBadges();
        refreshConvs();
      }
    };
    const unsub = api.subscribeMessages((event) => {
      const m = event.message || event.old;
      const inCurrentChat = Boolean(other && m && (
        m.sender_id === other.id || m.receiver_id === other.id
      ));
      if (inCurrentChat && event.eventType === "INSERT" && m.sender_id === other.id) {
        applyRealtimeMessage(event, msgHtml, true);
        api.markRead(other.id).then(refreshConvs).catch(() => {});
      } else if (inCurrentChat) applyRealtimeMessage(event, msgHtml, true);
      else if (event.eventType === "INSERT") {
        toast(t("new_message"));
        refreshBadges();
        refreshConvs();
      }
    });
    const groupIds = [...new Set([...groups.map((g) => g.id), ...(group ? [group.id] : [])])];
    const unsubGroups = api.subscribeGroups(groupIds, (event) => {
      const m = event.message || event.old;
      if (!m) return;
      const current = Boolean(group && m.conversation_id === group.id);
      if (event.eventType !== "INSERT") {
        applyRealtimeMessage(event, gMsgHtml, current);
        return;
      }
      if (group && m.conversation_id === group.id) {
        applyRealtimeMessage(event, gMsgHtml, true);
        if (m.sender_id !== me.id) api.markGroupRead(group.id).then(refreshBadges).catch(() => {});
      } else {
        toast(t("new_message"));
        refreshBadges();
        refreshConvs();
      }
    });
    return () => {
      stopVoiceRecording();
      unsub();
      unsubGroups();
      unsubPresence();
      unsubNotes();
      unsubGroupCalls();
      if (window.__nexaCall) window.__nexaCall.close();
    };
  }

  // ---------------------------------------------------------------- cerca de amigos
  async function viewCloseFriends(tk) {
    const [members, following] = await Promise.all([api.closeFriends(), api.listFollows(me.id, "following")]);
    const original = new Set(members.map((m) => m.id));
    const chosen = new Set(original);
    const known = new Map();
    for (const u of [...members, ...following]) known.set(u.id, u);

    const page = paint(tk, `
      <section class="card cf-page">
        <header class="cf-head">
          <a class="icon-btn" href="#/u/${encodeURIComponent(me.username)}" aria-label="${t("back")}">${icon("back")}</a>
          <h1>${t("close_friends")}</h1>
          <span class="cf-chip">${icon("star")}${t("cf_badge")}</span>
        </header>
        <p class="muted small">${t("cf_sub")}</p>
        <div class="cf-count">
          <strong data-cf-count>${chosen.size}</strong>
          <span class="muted">${t("cf_count")}</span>
        </div>
        <label class="search-box">${icon("search")}<input type="search" id="cfQ" placeholder="${t("cf_search")}" autocomplete="off" aria-label="${t("cf_search")}"></label>
        <div class="list" id="cfList"></div>
        <div class="row cf-actions">
          <button class="btn primary" type="button" data-cf-save>${t("save_changes")}</button>
          <a class="btn ghost" href="#/u/${encodeURIComponent(me.username)}">${t("cancel")}</a>
        </div>
      </section>`, "narrow");
    if (!page) return;

    const list = $("#cfList", page);

    function row(u) {
      const on = chosen.has(u.id);
      return `<button type="button" class="user-row cf-row ${on ? "on" : ""}" data-id="${esc(u.id)}">
        ${avatar(u, "md")}
        <span class="user-meta"><strong>${esc(u.username)}</strong>${u.full_name ? `<span class="muted small">${esc(u.full_name)}</span>` : ""}</span>
        <span class="cf-toggle ${on ? "on" : ""}">${icon(on ? "check" : "plus")}<em>${on ? t("cf_remove") : t("cf_add")}</em></span>
      </button>`;
    }

    function draw(list2 = [...known.values()].sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)) || a.username.localeCompare(b.username))) {
      list.innerHTML = list2.length ? list2.map(row).join("") : `<p class="muted pad">${t("cf_empty")}</p>`;
      $$("[data-id]", list).forEach((b) => {
        b.onclick = () => {
          const id = b.dataset.id;
          if (chosen.has(id)) chosen.delete(id); else chosen.add(id);
          $("[data-cf-count]", page).textContent = chosen.size;
          draw(list2);
        };
      });
    }
    draw();

    let timer = null;
    $("#cfQ", page).addEventListener("input", (e) => {
      clearTimeout(timer);
      const q = e.target.value.trim();
      if (!q) { draw(); return; }
      timer = setTimeout(async () => {
        try {
          const found = await api.searchProfiles(q);
          found.forEach((u) => known.set(u.id, u));
          draw(found.filter((u) => u.id !== me.id));
        } catch (err) { toast(err.message, "error"); }
      }, 240);
    });

    $("[data-cf-save]", page).onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const added = [...chosen].filter((id) => !original.has(id));
        const removed = [...original].filter((id) => !chosen.has(id));
        for (const id of added) await api.addCloseFriend(id);
        for (const id of removed) await api.removeCloseFriend(id);
        toast(t("cf_saved"));
        go(`#/u/${encodeURIComponent(me.username)}`);
      } catch (ex) {
        toast(ex.message, "error");
        btn.disabled = false;
      }
    };
  }

  // ---------------------------------------------------------------- archivo y destacados
  async function viewArchive(tk) {
    const [stories, list] = await Promise.all([api.myStories(), api.highlights(me.id)]);
    const tileHtml = (s) => {
      const src = storySrc(s);
      const media = s.media_type === "video"
        ? (src ? `<video src="${esc(src)}" muted playsinline preload="metadata"></video>` : `<span class="arch-ph">${icon("reels")}</span>`)
        : (src ? `<img src="${esc(src)}" alt="" loading="lazy">` : `<span class="arch-ph">${icon("camera")}</span>`);
      return `<article class="arch-item card" data-sid="${esc(s.id)}">
        <div class="arch-media">${media}</div>
        <div class="arch-body">
          <span class="arch-meta">${audBadge(s.audience)}<span class="muted small">${timeAgo(s.created_at)}</span></span>
          <div class="row">
            <button class="btn small" type="button" data-arch-hl>${icon("star")}${t("add_highlight")}</button>
            <button class="btn small ghost" type="button" data-arch-del aria-label="${t("delete_story")}">${icon("trash")}</button>
          </div>
        </div>
      </article>`;
    };
    const hlHtml = list.length ? list.map((h) => `
      <div class="hl-row card" data-hid="${esc(h.id)}">
        <span class="hl-ring">${h.cover && storySrc(h.cover) ? `<img src="${esc(storySrc(h.cover))}" alt="">` : icon("star")}</span>
        <span class="user-meta"><strong>${esc(h.title || t("highlight"))}</strong></span>
        <button class="icon-btn" type="button" data-hl-rename aria-label="${t("rename_highlight")}">${icon("text")}</button>
        <button class="icon-btn" type="button" data-hl-del aria-label="${t("delete_highlight")}">${icon("trash")}</button>
      </div>`).join("") : `<p class="muted pad">${t("no_highlights")}</p>`;

    const page = paint(tk, `
      <header class="arch-head">
        <a class="icon-btn" href="#/u/${encodeURIComponent(me.username)}" aria-label="${t("back")}">${icon("back")}</a>
        <h1>${t("archive")}</h1>
      </header>
      <h2 class="section-title">${t("highlights")}</h2>
      <div class="hl-list">${hlHtml}</div>
      <h2 class="section-title">${t("your_stories")}</h2>
      ${stories.length ? `<div class="arch-grid">${stories.map(tileHtml).join("")}</div>`
        : emptyState(t("archive_empty"), t("archive_empty_text"), `<button class="btn primary" data-create="story">${t("create_story")}</button>`)}`, "wide");
    if (!page) return;

    page.addEventListener("click", async (e) => {
      const item = e.target.closest("[data-sid]");
      const hlRow = e.target.closest("[data-hid]");
      if (item) {
        const id = item.dataset.sid;
        if (e.target.closest("[data-arch-del]")) {
          if (!confirm(t("confirm_delete_story"))) return;
          try {
            await api.deleteStory(id);
            item.remove();
            toast(t("story_deleted"));
          } catch (ex) { toast(ex.message, "error"); }
          return;
        }
        if (e.target.closest("[data-arch-hl]")) {
          const title = await askText(t("highlight_title"), t("highlight"), t("highlight"));
          if (!title) return;
          try {
            const res = await api.saveStoryHighlight({ title, storyIds: [id] });
            toast(t(res.created ? "highlight_saved" : (res.added ? "highlight_added" : "highlight_already")));
            route();
          } catch (ex) { toast(ex.message, "error"); }
          return;
        }
        const one = stories.find((x) => x.id === id);
        if (one) openStories([{ user: me, stories: [one] }], 0);
        return;
      }
      if (hlRow) {
        const id = hlRow.dataset.hid;
        if (e.target.closest("[data-hl-del]")) {
          if (!confirm(t("delete_highlight_confirm"))) return;
          try {
            await api.deleteHighlight(id);
            hlRow.remove();
            const box = hlRow.parentElement;
            if (box && !box.querySelector(".hl-row")) box.innerHTML = `<p class="muted pad">${t("no_highlights")}</p>`;
            toast(t("deleted"));
          }
          catch (ex) { toast(ex.message, "error"); }
          return;
        }
        if (e.target.closest("[data-hl-rename]")) {
          const cur = hlRow.querySelector("strong").textContent;
          const title = await askText(t("rename_highlight"), cur, t("highlight"));
          if (!title) return;
          try { await api.renameHighlight(id, title); hlRow.querySelector("strong").textContent = title; toast(t("saved")); }
          catch (ex) { toast(ex.message, "error"); }
        }
      }
    });
  }

  // ---------------------------------------------------------------- crear
  function openCreate(kind = "post") {
    if (kind === "story") { openStoryEditor(); return; }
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
    $$("input[name=kind]", form).forEach((r) => {
      r.onchange = () => {
        if (form.elements.kind.value === "story") { dlg.close(); openStoryEditor(); return; }
        sync();
      };
    });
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
