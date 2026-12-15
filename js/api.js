/*
 * Capa de datos de NEXA.
 * Ofrece la misma interfaz con dos motores:
 *  - Supabase (red social real, compartida entre usuarios)
 *  - Demo (todo se guarda en IndexedDB, solo en este navegador)
 */
(() => {
  "use strict";

  const cfg = window.NEXA_CONFIG || {};
  const isDemo = !(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);
  const DAY = 864e5;
  const MAX_MB = 50;
  const DEMO_MAX_MB = 25;
  const USERNAME_RE = /^[a-z0-9._]{3,24}$/;
  const PROFILE_FIELDS = ["username", "full_name", "bio", "avatar_url", "song_title", "song_artist", "song_url"];

  // ---------- utilidades comunes ----------
  const uuid = () =>
    (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(36).slice(2, 12);

  const normalizeUsername = (u) => String(u || "").trim().toLowerCase();

  function validateUsername(u) {
    if (!USERNAME_RE.test(u)) {
      throw new Error("El nombre de usuario debe tener de 3 a 24 caracteres: letras, números, punto o guion bajo.");
    }
  }

  function mediaTypeOf(file) {
    if (file.type.startsWith("video/")) return "video";
    if (file.type.startsWith("image/")) return "image";
    throw new Error("Solo se permiten fotos o videos.");
  }

  function checkFile(file, maxMb = MAX_MB) {
    if (!file) throw new Error("Elige una foto o un video.");
    if (file.size > maxMb * 1024 * 1024) throw new Error(`El archivo supera ${maxMb} MB.`);
    return mediaTypeOf(file);
  }

  function checkImage(file, maxMb) {
    if (checkFile(file, maxMb) !== "image") throw new Error("La foto de perfil debe ser una imagen.");
  }

  function checkAudio(file, maxMb = 20) {
    if (!file.type.startsWith("audio/")) throw new Error("La música debe ser un archivo de audio.");
    if (file.size > maxMb * 1024 * 1024) throw new Error(`El audio supera ${maxMb} MB.`);
  }

  function groupStories(rows, me) {
    const map = new Map();
    for (const s of rows) {
      if (!map.has(s.user_id)) map.set(s.user_id, { user: s.author, stories: [] });
      map.get(s.user_id).stories.push(s);
    }
    const groups = [...map.values()];
    groups.sort((a, b) => (b.user.id === me) - (a.user.id === me));
    return groups;
  }

  async function buildConversations(rows, me, fetchProfiles) {
    const map = new Map();
    for (const m of rows) {
      const other = m.sender_id === me ? m.receiver_id : m.sender_id;
      if (!map.has(other)) map.set(other, { otherId: other, last: m, unread: 0 });
      if (m.receiver_id === me && !m.read_at) map.get(other).unread++;
    }
    const list = [...map.values()];
    if (!list.length) return [];
    const profiles = await fetchProfiles(list.map((c) => c.otherId));
    const byId = new Map(profiles.map((p) => [p.id, p]));
    return list.map((c) => ({ ...c, other: byId.get(c.otherId) })).filter((c) => c.other);
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("No se pudo cargar Supabase. Revisa tu conexión a internet."));
      document.head.appendChild(s);
    });
  }

  const AUTH_ERRORS = {
    "Invalid login credentials": "Correo o contraseña incorrectos.",
    "Email not confirmed": "Confirma tu correo antes de iniciar sesión.",
    "User already registered": "Ya existe una cuenta con ese correo.",
  };
  const translate = (msg) => AUTH_ERRORS[msg] || msg;

  // ======================================================================
  // Motor Supabase
  // ======================================================================
  function supabaseApi(sb) {
    let user = null;
    const uid = () => {
      if (!user) throw new Error("Inicia sesión primero.");
      return user.id;
    };
    const ok = ({ data, error }) => {
      if (error) throw new Error(translate(error.message));
      return data;
    };
    const PROFILE = "id,username,full_name,bio,avatar_url,song_title,song_artist,song_url";
    const author = (table) => `author:profiles!${table}_user_id_fkey(id,username,avatar_url)`;
    const POST = `id,user_id,media_url,media_type,is_reel,caption,created_at,${author("posts")},likes(count),comments(count)`;
    const COMMENT = `id,body,created_at,user_id,${author("comments")}`;
    const clean = (q) => String(q || "").replace(/[%,()*\\:]/g, " ").trim();

    async function upload(file, folder) {
      const ext = ((file.name.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "")) || "bin";
      const path = `${uid()}/${folder}/${uuid()}.${ext}`;
      ok(await sb.storage.from("media").upload(path, file, { contentType: file.type || undefined }));
      return sb.storage.from("media").getPublicUrl(path).data.publicUrl;
    }

    async function followingIds(id = uid()) {
      const rows = ok(await sb.from("follows").select("following_id").eq("follower_id", id));
      return rows.map((r) => r.following_id);
    }

    async function decorate(rows) {
      if (!rows || !rows.length) return [];
      const ids = rows.map((p) => p.id);
      const mine = ok(await sb.from("likes").select("post_id").eq("user_id", uid()).in("post_id", ids));
      const liked = new Set(mine.map((r) => r.post_id));
      return rows.map(({ likes, comments, ...p }) => ({
        ...p,
        like_count: likes?.[0]?.count ?? 0,
        comment_count: comments?.[0]?.count ?? 0,
        liked: liked.has(p.id),
      }));
    }

    async function count(table, apply) {
      const r = await apply(sb.from(table).select("*", { count: "exact", head: true }));
      if (r.error) throw new Error(r.error.message);
      return r.count ?? 0;
    }

    return {
      mode: "supabase",
      myId: () => user?.id ?? null,

      async session() {
        const { data } = await sb.auth.getSession();
        user = data.session?.user ?? null;
        return user;
      },
      async signUp({ email, password, username }) {
        username = normalizeUsername(username);
        validateUsername(username);
        const taken = ok(await sb.from("profiles").select("id").eq("username", username).maybeSingle());
        if (taken) throw new Error("Ese nombre de usuario ya está en uso.");
        const data = ok(await sb.auth.signUp({
          email: String(email).trim(),
          password,
          options: { data: { username }, emailRedirectTo: location.href.split("#")[0] },
        }));
        user = data.session?.user ?? null;
        return { needsConfirmation: !data.session };
      },
      async signIn({ email, password }) {
        const data = ok(await sb.auth.signInWithPassword({ email: String(email).trim(), password }));
        user = data.user;
        return user;
      },
      async signOut() {
        await sb.auth.signOut();
        user = null;
      },

      // ----- perfiles -----
      async getProfile(id) {
        return ok(await sb.from("profiles").select(PROFILE).eq("id", id).maybeSingle());
      },
      async getProfileByUsername(u) {
        return ok(await sb.from("profiles").select(PROFILE).eq("username", normalizeUsername(u)).maybeSingle());
      },
      async updateProfile(patch, { avatarFile, songFile } = {}) {
        const p = {};
        for (const k of PROFILE_FIELDS) if (patch[k] !== undefined) p[k] = String(patch[k]);
        if (p.username !== undefined) {
          p.username = normalizeUsername(p.username);
          validateUsername(p.username);
        }
        if (avatarFile) { checkImage(avatarFile); p.avatar_url = await upload(avatarFile, "avatars"); }
        if (songFile) { checkAudio(songFile); p.song_url = await upload(songFile, "music"); }
        const r = await sb.from("profiles").update(p).eq("id", uid()).select(PROFILE).single();
        if (r.error?.code === "23505") throw new Error("Ese nombre de usuario ya está en uso.");
        return ok(r);
      },
      async searchProfiles(q) {
        q = clean(q);
        if (!q) return [];
        return ok(await sb.from("profiles").select(PROFILE)
          .or(`username.ilike.%${q}%,full_name.ilike.%${q}%`).limit(20));
      },
      async stats(id) {
        const [posts, followers, following] = await Promise.all([
          count("posts", (b) => b.eq("user_id", id)),
          count("follows", (b) => b.eq("following_id", id)),
          count("follows", (b) => b.eq("follower_id", id)),
        ]);
        return { posts, followers, following };
      },

      // ----- seguidores -----
      async isFollowing(id) {
        const r = ok(await sb.from("follows").select("follower_id")
          .eq("follower_id", uid()).eq("following_id", id).maybeSingle());
        return !!r;
      },
      async follow(id) { ok(await sb.from("follows").insert({ follower_id: uid(), following_id: id })); },
      async unfollow(id) { ok(await sb.from("follows").delete().eq("follower_id", uid()).eq("following_id", id)); },
      async listFollows(id, which) {
        const fk = which === "followers" ? "follows_follower_id_fkey" : "follows_following_id_fkey";
        const col = which === "followers" ? "following_id" : "follower_id";
        const rows = ok(await sb.from("follows").select(`p:profiles!${fk}(id,username,full_name,avatar_url)`).eq(col, id));
        return rows.map((r) => r.p).filter(Boolean);
      },

      // ----- publicaciones y reels -----
      async createPost({ file, caption, isReel }) {
        const media_type = checkFile(file);
        if (isReel && media_type !== "video") throw new Error("Los reels deben ser videos.");
        const media_url = await upload(file, "posts");
        return ok(await sb.from("posts").insert({
          user_id: uid(), media_url, media_type, is_reel: !!isReel, caption: String(caption || "").slice(0, 2200),
        }).select("id").single());
      },
      async deletePost(id) { ok(await sb.from("posts").delete().eq("id", id).eq("user_id", uid())); },
      async feed() {
        const ids = [...(await followingIds()), uid()];
        return decorate(ok(await sb.from("posts").select(POST).in("user_id", ids)
          .order("created_at", { ascending: false }).limit(50)));
      },
      async explore() {
        return decorate(ok(await sb.from("posts").select(POST).order("created_at", { ascending: false }).limit(60)));
      },
      async reels() {
        return decorate(ok(await sb.from("posts").select(POST).eq("media_type", "video")
          .order("created_at", { ascending: false }).limit(30)));
      },
      async userPosts(id) {
        return decorate(ok(await sb.from("posts").select(POST).eq("user_id", id)
          .order("created_at", { ascending: false }).limit(90)));
      },
      async getPost(id) {
        const r = ok(await sb.from("posts").select(POST).eq("id", id).maybeSingle());
        return r ? (await decorate([r]))[0] : null;
      },
      async searchPosts(q) {
        q = clean(q);
        if (!q) return [];
        return decorate(ok(await sb.from("posts").select(POST).ilike("caption", `%${q}%`)
          .order("created_at", { ascending: false }).limit(40)));
      },

      // ----- me gusta y comentarios -----
      async setLike(postId, like) {
        if (like) {
          const r = await sb.from("likes").insert({ user_id: uid(), post_id: postId });
          if (r.error && r.error.code !== "23505") throw new Error(r.error.message);
        } else {
          ok(await sb.from("likes").delete().eq("user_id", uid()).eq("post_id", postId));
        }
      },
      async comments(postId) {
        return ok(await sb.from("comments").select(COMMENT).eq("post_id", postId).order("created_at"));
      },
      async addComment(postId, body) {
        body = String(body || "").trim().slice(0, 500);
        if (!body) throw new Error("Escribe un comentario.");
        return ok(await sb.from("comments").insert({ post_id: postId, user_id: uid(), body }).select(COMMENT).single());
      },

      // ----- historias -----
      async createStory(file) {
        const media_type = checkFile(file);
        const media_url = await upload(file, "stories");
        ok(await sb.from("stories").insert({ user_id: uid(), media_url, media_type }));
      },
      async stories() {
        const ids = [uid(), ...(await followingIds())];
        const rows = ok(await sb.from("stories").select(`id,user_id,media_url,media_type,created_at,${author("stories")}`)
          .in("user_id", ids).gt("expires_at", new Date().toISOString()).order("created_at"));
        return groupStories(rows, uid());
      },

      // ----- mensajes -----
      async conversations() {
        const me = uid();
        const rows = ok(await sb.from("messages").select("*")
          .or(`sender_id.eq.${me},receiver_id.eq.${me}`).order("created_at", { ascending: false }).limit(300));
        return buildConversations(rows, me, async (ids) => ok(await sb.from("profiles").select(PROFILE).in("id", ids)));
      },
      async messages(otherId) {
        const me = uid();
        return ok(await sb.from("messages").select("*")
          .or(`and(sender_id.eq.${me},receiver_id.eq.${otherId}),and(sender_id.eq.${otherId},receiver_id.eq.${me})`)
          .order("created_at").limit(500));
      },
      async sendMessage(otherId, body) {
        body = String(body || "").trim().slice(0, 2000);
        if (!body) throw new Error("Escribe un mensaje.");
        return ok(await sb.from("messages").insert({ sender_id: uid(), receiver_id: otherId, body }).select("*").single());
      },
      async markRead(otherId) {
        ok(await sb.from("messages").update({ read_at: new Date().toISOString() })
          .eq("receiver_id", uid()).eq("sender_id", otherId).is("read_at", null));
      },
      subscribeMessages(cb) {
        const ch = sb.channel("dm-" + uid())
          .on("postgres_changes",
            { event: "INSERT", schema: "public", table: "messages", filter: `receiver_id=eq.${uid()}` },
            (payload) => cb(payload.new))
          .subscribe();
        return () => sb.removeChannel(ch);
      },

      // ----- notificaciones -----
      async notifications() {
        return ok(await sb.from("notifications")
          .select("id,type,post_id,created_at,read,actor:profiles!notifications_actor_id_fkey(id,username,avatar_url)")
          .eq("user_id", uid()).order("created_at", { ascending: false }).limit(50));
      },
      async markNotificationsRead() {
        ok(await sb.from("notifications").update({ read: true }).eq("user_id", uid()).eq("read", false));
      },
      async unreadCounts() {
        const me = uid();
        const [notifications, messages] = await Promise.all([
          count("notifications", (b) => b.eq("user_id", me).eq("read", false)),
          count("messages", (b) => b.eq("receiver_id", me).is("read_at", null)),
        ]);
        return { notifications, messages };
      },
    };
  }

  // ======================================================================
  // Motor demo (IndexedDB)
  // ======================================================================
  function openDb() {
    return new Promise((resolve, reject) => {
      const r = indexedDB.open("nexa-demo", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  async function idbGet() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction("kv").objectStore("kv").get("state");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbSet(value) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(value, "state");
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  const fileToDataUrl = (f) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });

  function art(c1, c2, label, w = 1080, h = 1080) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>` +
      `<rect width="${w}" height="${h}" fill="url(#g)"/>` +
      `<circle cx="${w * 0.72}" cy="${h * 0.28}" r="${w * 0.17}" fill="rgba(255,255,255,.2)"/>` +
      `<circle cx="${w * 0.25}" cy="${h * 0.75}" r="${w * 0.25}" fill="rgba(255,255,255,.1)"/>` +
      `<text x="${w * 0.075}" y="${h * 0.9}" font-family="Arial, Helvetica, sans-serif" font-size="${w * 0.067}" font-weight="700" fill="#fff">${label}</text></svg>`;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }
  function avatarArt(letter, c1, c2) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="200" height="200" fill="url(#g)"/><text x="100" y="128" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="88" font-weight="700" fill="#fff">${letter}</text></svg>`;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  const SEED_IDS = ["seed-nexa", "seed-luna", "seed-marco"];

  function seed() {
    const t = Date.now();
    const ago = (h) => new Date(t - h * 36e5).toISOString();
    const until = (h) => new Date(t + h * 36e5).toISOString();
    const base = { email: "", password: null, song_title: "", song_artist: "", song_url: "" };
    const [N, L, M] = SEED_IDS;
    const users = [
      { ...base, id: N, username: "nexa", full_name: "NEXA", bio: "Cuenta oficial. Bienvenido a tu nueva red social.",
        avatar_url: avatarArt("N", "#8b7cff", "#4b8fff"), created_at: ago(100) },
      { ...base, id: L, username: "luna.art", full_name: "Luna Ríos", bio: "Ilustración, color y café.",
        avatar_url: avatarArt("L", "#ff7ab6", "#ffb36b"), song_title: "Atardecer", song_artist: "Lo-fi Collective", created_at: ago(90) },
      { ...base, id: M, username: "marco.dev", full_name: "Marco Díaz", bio: "Programando cosas bonitas desde NYC.",
        avatar_url: avatarArt("M", "#38d39f", "#2b8cff"), created_at: ago(80) },
    ];
    const post = (id, user_id, media_url, caption, created_at) =>
      ({ id, user_id, media_url, media_type: "image", is_reel: false, caption, created_at });
    const posts = [
      post("seed-p1", L, art("#ff7ab6", "#7b5cff", "Nuevos colores"), "Probando una paleta nueva para mi próxima serie.", ago(3)),
      post("seed-p2", M, art("#1fd1a5", "#246bff", "Hola, mundo"), "Mi primer post en NEXA. ¿Qué están construyendo hoy?", ago(8)),
      post("seed-p3", N, art("#8b7cff", "#4b8fff", "Bienvenido a NEXA"), "Sigue a personas, comparte fotos y videos, y publica historias que duran 24 horas.", ago(20)),
      post("seed-p4", L, art("#ffb36b", "#ff4d6d", "Atardecer"), "Atardecer desde la azotea.", ago(30)),
      post("seed-p5", M, art("#22243a", "#8b7cff", "Modo nocturno"), "Modo oscuro activado.", ago(50)),
    ];
    const follows = [];
    for (const a of SEED_IDS) for (const b of SEED_IDS) if (a !== b) follows.push({ follower_id: a, following_id: b, created_at: ago(70) });
    return {
      version: 1,
      users,
      follows,
      posts,
      likes: [
        { user_id: M, post_id: "seed-p1", created_at: ago(2) },
        { user_id: N, post_id: "seed-p1", created_at: ago(2) },
        { user_id: L, post_id: "seed-p2", created_at: ago(6) },
      ],
      comments: [
        { id: "seed-c1", post_id: "seed-p3", user_id: L, body: "¡Qué emoción estrenar esto!", created_at: ago(18) },
        { id: "seed-c2", post_id: "seed-p1", user_id: M, body: "Esos colores se ven increíbles.", created_at: ago(2) },
      ],
      stories: [
        { id: "seed-s1", user_id: L, media_url: art("#ff7ab6", "#4b8fff", "Historia del día", 1080, 1920), media_type: "image", created_at: ago(1), expires_at: until(23) },
        { id: "seed-s2", user_id: N, media_url: art("#8b7cff", "#22243a", "Novedades de NEXA", 1080, 1920), media_type: "image", created_at: ago(2), expires_at: until(22) },
      ],
      messages: [],
      notifications: [],
    };
  }

  const REPLIES = [
    "¡Hola! Gracias por escribir.",
    "¡Qué bien! Esto es el modo demo de NEXA.",
    "Cuando conectes Supabase, tus amigos podrán responderte de verdad.",
    "Me encanta lo que estás construyendo.",
  ];

  async function demoApi() {
    const SESSION_KEY = "nexa-demo-session";
    let s = null;
    try { s = await idbGet(); } catch (e) { console.warn("IndexedDB no disponible; los datos no se guardarán.", e); }
    if (!s || s.version !== 1) s = seed();

    async function save() {
      try { await idbSet(s); } catch (e) { console.warn("No se pudo guardar el modo demo:", e); }
    }
    await save();

    let me = localStorage.getItem(SESSION_KEY);
    if (me && !s.users.some((u) => u.id === me)) { me = null; localStorage.removeItem(SESSION_KEY); }

    const listeners = new Set();
    const now = () => new Date().toISOString();
    const uid = () => { if (!me) throw new Error("Inicia sesión primero."); return me; };
    const findUser = (id) => s.users.find((u) => u.id === id);
    const pub = (u) => u ? {
      id: u.id, username: u.username, full_name: u.full_name || "", bio: u.bio || "", avatar_url: u.avatar_url || "",
      song_title: u.song_title || "", song_artist: u.song_artist || "", song_url: u.song_url || "",
    } : null;
    const author = (id) => {
      const u = findUser(id);
      return u ? { id: u.id, username: u.username, avatar_url: u.avatar_url || "" } : { id, username: "desconocido", avatar_url: "" };
    };
    const deco = (p) => ({
      ...p,
      author: author(p.user_id),
      like_count: s.likes.filter((l) => l.post_id === p.id).length,
      comment_count: s.comments.filter((c) => c.post_id === p.id).length,
      liked: s.likes.some((l) => l.post_id === p.id && l.user_id === me),
    });
    const byNew = (a, b) => b.created_at.localeCompare(a.created_at);
    const byOld = (a, b) => a.created_at.localeCompare(b.created_at);
    const followingIds = (id = uid()) => s.follows.filter((f) => f.follower_id === id).map((f) => f.following_id);
    const isFollowing = (id) => s.follows.some((f) => f.follower_id === uid() && f.following_id === id);
    const notify = (to, type, post_id = null) => {
      if (to === me) return;
      s.notifications.push({ id: uuid(), user_id: to, actor_id: me, type, post_id, created_at: now(), read: false });
    };

    function autoReply(from, to) {
      setTimeout(async () => {
        const msg = { id: uuid(), sender_id: from, receiver_id: to, body: REPLIES[Math.floor(Math.random() * REPLIES.length)], created_at: now(), read_at: null };
        s.messages.push(msg);
        await save();
        listeners.forEach((cb) => { try { cb(msg); } catch (e) { console.error(e); } });
      }, 1400);
    }

    return {
      mode: "demo",
      myId: () => me,

      async session() { return me ? { id: me } : null; },
      async signUp({ email, password, username }) {
        email = String(email || "").trim().toLowerCase();
        username = normalizeUsername(username);
        validateUsername(username);
        if (String(password || "").length < 6) throw new Error("La contraseña debe tener al menos 6 caracteres.");
        if (s.users.some((u) => u.email === email)) throw new Error("Ya existe una cuenta con ese correo.");
        if (s.users.some((u) => u.username === username)) throw new Error("Ese nombre de usuario ya está en uso.");
        const u = { id: uuid(), email, password, username, full_name: "", bio: "", avatar_url: "", song_title: "", song_artist: "", song_url: "", created_at: now() };
        s.users.push(u);
        for (const sid of SEED_IDS) s.follows.push({ follower_id: u.id, following_id: sid, created_at: now() });
        s.follows.push({ follower_id: SEED_IDS[0], following_id: u.id, created_at: now() });
        s.notifications.push({ id: uuid(), user_id: u.id, actor_id: SEED_IDS[0], type: "follow", post_id: null, created_at: now(), read: false });
        me = u.id;
        localStorage.setItem(SESSION_KEY, me);
        await save();
        return { needsConfirmation: false };
      },
      async signIn({ email, password }) {
        email = String(email || "").trim().toLowerCase();
        const u = s.users.find((x) => x.email === email && x.password && x.password === password);
        if (!u) throw new Error("Correo o contraseña incorrectos.");
        me = u.id;
        localStorage.setItem(SESSION_KEY, me);
        return { id: me };
      },
      async signOut() { me = null; localStorage.removeItem(SESSION_KEY); },

      async getProfile(id) { return pub(findUser(id)); },
      async getProfileByUsername(u) { return pub(s.users.find((x) => x.username === normalizeUsername(u))); },
      async updateProfile(patch, { avatarFile, songFile } = {}) {
        const u = findUser(uid());
        const p = {};
        for (const k of PROFILE_FIELDS) if (patch[k] !== undefined) p[k] = String(patch[k]);
        if (p.username !== undefined) {
          p.username = normalizeUsername(p.username);
          validateUsername(p.username);
          if (s.users.some((x) => x.username === p.username && x.id !== u.id)) throw new Error("Ese nombre de usuario ya está en uso.");
        }
        if (avatarFile) { checkImage(avatarFile, 5); p.avatar_url = await fileToDataUrl(avatarFile); }
        if (songFile) { checkAudio(songFile, 15); p.song_url = await fileToDataUrl(songFile); }
        Object.assign(u, p);
        await save();
        return pub(u);
      },
      async searchProfiles(q) {
        q = String(q || "").trim().toLowerCase();
        if (!q) return [];
        return s.users.filter((u) => u.username.includes(q) || (u.full_name || "").toLowerCase().includes(q)).slice(0, 20).map(pub);
      },
      async stats(id) {
        return {
          posts: s.posts.filter((p) => p.user_id === id).length,
          followers: s.follows.filter((f) => f.following_id === id).length,
          following: s.follows.filter((f) => f.follower_id === id).length,
        };
      },

      async isFollowing(id) { return isFollowing(id); },
      async follow(id) {
        if (id === uid() || isFollowing(id)) return;
        s.follows.push({ follower_id: me, following_id: id, created_at: now() });
        notify(id, "follow");
        await save();
      },
      async unfollow(id) {
        s.follows = s.follows.filter((f) => !(f.follower_id === uid() && f.following_id === id));
        await save();
      },
      async listFollows(id, which) {
        const ids = which === "followers"
          ? s.follows.filter((f) => f.following_id === id).map((f) => f.follower_id)
          : s.follows.filter((f) => f.follower_id === id).map((f) => f.following_id);
        return ids.map(findUser).filter(Boolean).map(pub);
      },

      async createPost({ file, caption, isReel }) {
        const media_type = checkFile(file, DEMO_MAX_MB);
        if (isReel && media_type !== "video") throw new Error("Los reels deben ser videos.");
        const p = { id: uuid(), user_id: uid(), media_url: await fileToDataUrl(file), media_type, is_reel: !!isReel,
          caption: String(caption || "").slice(0, 2200), created_at: now() };
        s.posts.push(p);
        await save();
        return { id: p.id };
      },
      async deletePost(id) {
        const p = s.posts.find((x) => x.id === id && x.user_id === uid());
        if (!p) return;
        s.posts = s.posts.filter((x) => x !== p);
        s.likes = s.likes.filter((l) => l.post_id !== id);
        s.comments = s.comments.filter((c) => c.post_id !== id);
        s.notifications = s.notifications.filter((n) => n.post_id !== id);
        await save();
      },
      async feed() {
        const ids = new Set([uid(), ...followingIds()]);
        return s.posts.filter((p) => ids.has(p.user_id)).sort(byNew).slice(0, 50).map(deco);
      },
      async explore() { return [...s.posts].sort(byNew).slice(0, 60).map(deco); },
      async reels() { return s.posts.filter((p) => p.media_type === "video").sort(byNew).slice(0, 30).map(deco); },
      async userPosts(id) { return s.posts.filter((p) => p.user_id === id).sort(byNew).map(deco); },
      async getPost(id) { const p = s.posts.find((x) => x.id === id); return p ? deco(p) : null; },
      async searchPosts(q) {
        q = String(q || "").trim().toLowerCase();
        if (!q) return [];
        return s.posts.filter((p) => p.caption.toLowerCase().includes(q)).sort(byNew).slice(0, 40).map(deco);
      },

      async setLike(postId, like) {
        const has = s.likes.some((l) => l.post_id === postId && l.user_id === uid());
        if (like && !has) {
          s.likes.push({ user_id: me, post_id: postId, created_at: now() });
          const p = s.posts.find((x) => x.id === postId);
          if (p) notify(p.user_id, "like", postId);
        } else if (!like && has) {
          s.likes = s.likes.filter((l) => !(l.post_id === postId && l.user_id === me));
        }
        await save();
      },
      async comments(postId) {
        return s.comments.filter((c) => c.post_id === postId).sort(byOld).map((c) => ({ ...c, author: author(c.user_id) }));
      },
      async addComment(postId, body) {
        body = String(body || "").trim().slice(0, 500);
        if (!body) throw new Error("Escribe un comentario.");
        const c = { id: uuid(), post_id: postId, user_id: uid(), body, created_at: now() };
        s.comments.push(c);
        const p = s.posts.find((x) => x.id === postId);
        if (p) notify(p.user_id, "comment", postId);
        await save();
        return { ...c, author: author(c.user_id) };
      },

      async createStory(file) {
        const media_type = checkFile(file, DEMO_MAX_MB);
        s.stories.push({ id: uuid(), user_id: uid(), media_url: await fileToDataUrl(file), media_type,
          created_at: now(), expires_at: new Date(Date.now() + DAY).toISOString() });
        await save();
      },
      async stories() {
        const ids = new Set([uid(), ...followingIds()]);
        const t = now();
        const rows = s.stories.filter((x) => ids.has(x.user_id) && x.expires_at > t).sort(byOld)
          .map((x) => ({ ...x, author: author(x.user_id) }));
        return groupStories(rows, me);
      },

      async conversations() {
        const m = uid();
        const rows = s.messages.filter((x) => x.sender_id === m || x.receiver_id === m).sort(byNew);
        return buildConversations(rows, m, async (ids) => ids.map(findUser).filter(Boolean).map(pub));
      },
      async messages(otherId) {
        const m = uid();
        return s.messages.filter((x) => (x.sender_id === m && x.receiver_id === otherId) || (x.sender_id === otherId && x.receiver_id === m)).sort(byOld);
      },
      async sendMessage(otherId, body) {
        body = String(body || "").trim().slice(0, 2000);
        if (!body) throw new Error("Escribe un mensaje.");
        if (!findUser(otherId)) throw new Error("Esa cuenta no existe.");
        const msg = { id: uuid(), sender_id: uid(), receiver_id: otherId, body, created_at: now(), read_at: null };
        s.messages.push(msg);
        await save();
        if (SEED_IDS.includes(otherId)) autoReply(otherId, me);
        return msg;
      },
      async markRead(otherId) {
        const m = uid();
        let changed = false;
        for (const x of s.messages) {
          if (x.receiver_id === m && x.sender_id === otherId && !x.read_at) { x.read_at = now(); changed = true; }
        }
        if (changed) await save();
      },
      subscribeMessages(cb) { listeners.add(cb); return () => listeners.delete(cb); },

      async notifications() {
        return s.notifications.filter((n) => n.user_id === uid()).sort(byNew).slice(0, 50).map((n) => ({ ...n, actor: author(n.actor_id) }));
      },
      async markNotificationsRead() {
        let changed = false;
        for (const n of s.notifications) if (n.user_id === uid() && !n.read) { n.read = true; changed = true; }
        if (changed) await save();
      },
      async unreadCounts() {
        const m = uid();
        return {
          notifications: s.notifications.filter((n) => n.user_id === m && !n.read).length,
          messages: s.messages.filter((x) => x.receiver_id === m && !x.read_at).length,
        };
      },
    };
  }

  window.NexaApi = {
    isDemo,
    async create() {
      if (isDemo) return demoApi();
      if (!window.supabase) await loadScript("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2");
      return supabaseApi(window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY));
    },
  };
})();
