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
  const T = (k, v) => (window.NexaI18n ? window.NexaI18n.t(k, v) : k);
  const PROFILE_FIELDS = ["username", "full_name", "bio", "avatar_url", "song_title", "song_artist", "song_url"];
  const STUN_SERVERS = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ];

  // ---------- utilidades comunes ----------
  const uuid = () =>
    (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(36).slice(2, 12);

  const normalizeUsername = (u) => String(u || "").trim().toLowerCase();

  function validateUsername(u) {
    if (!USERNAME_RE.test(u)) {
      throw new Error(T("e_username"));
    }
  }

  function mediaTypeOf(file) {
    if (file.type.startsWith("video/")) return "video";
    if (file.type.startsWith("image/")) return "image";
    throw new Error(T("e_only_media"));
  }

  function checkFile(file, maxMb = MAX_MB) {
    if (!file) throw new Error(T("e_choose_media"));
    if (file.size > maxMb * 1024 * 1024) throw new Error(T("e_file_big", { mb: maxMb }));
    return mediaTypeOf(file);
  }

  function checkImage(file, maxMb) {
    if (checkFile(file, maxMb) !== "image") throw new Error(T("e_avatar_image"));
  }

  function checkAudio(file, maxMb = 20) {
    if (!file.type.startsWith("audio/")) throw new Error(T("e_audio"));
    if (file.size > maxMb * 1024 * 1024) throw new Error(T("e_audio_big", { mb: maxMb }));
  }

  function attachmentKind(file) {
    if (file.type.startsWith("image/")) return "image";
    if (file.type.startsWith("video/")) return "video";
    if (file.type.startsWith("audio/")) return "audio";
    return "file";
  }

  // Solo se envían al insert las columnas de adjunto que existen.
  function cleanAttachment(a) {
    if (!a || !a.attachment_path) return null;
    return {
      attachment_path: String(a.attachment_path),
      attachment_type: ["image", "video", "audio", "file"].includes(a.attachment_type) ? a.attachment_type : "file",
      attachment_name: String(a.attachment_name || "").slice(0, 200),
      attachment_mime: String(a.attachment_mime || "").slice(0, 120),
      attachment_bytes: Number(a.attachment_bytes) || null,
    };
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
      s.onerror = () => reject(new Error(T("e_supabase")));
      document.head.appendChild(s);
    });
  }

  const AUTH_ERRORS = {
    "Invalid login credentials": "e_login",
    "Email not confirmed": "e_not_confirmed",
    "User already registered": "e_registered",
  };
  const translate = (msg) => (AUTH_ERRORS[msg] ? T(AUTH_ERRORS[msg]) : msg);

  // ======================================================================
  // Motor Supabase
  // ======================================================================
  function supabaseApi(sb) {
    let user = null;
    const uid = () => {
      if (!user) throw new Error(T("e_login_first"));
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
    let iceCache = null;

    async function upload(file, folder) {
      const ext = ((file.name.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "")) || "bin";
      const path = `${uid()}/${folder}/${uuid()}.${ext}`;
      ok(await sb.storage.from("media").upload(path, file, { contentType: file.type || undefined }));
      return sb.storage.from("media").getPublicUrl(path).data.publicUrl;
    }

    // Servidores ICE: config.js manda; si no hay TURN fijo, se piden
    // credenciales temporales a la función turn-credentials (Cloudflare TURN).
    // Si la función falla o no está configurada, la llamada sigue con STUN.
    async function iceServers() {
      const cfg = window.NEXA_CONFIG || {};
      if (Array.isArray(cfg.ICE_SERVERS) && cfg.ICE_SERVERS.length) return cfg.ICE_SERVERS;
      if (iceCache && Date.now() - iceCache.at < 45 * 60 * 1000) return iceCache.list;
      try {
        const { data, error } = await sb.functions.invoke(cfg.TURN_FUNCTION || "turn-credentials", { body: {} });
        if (error) throw error;
        const list = Array.isArray(data && data.iceServers) ? data.iceServers : [];
        if (!list.length) return STUN_SERVERS;
        const all = [...STUN_SERVERS, ...list];
        iceCache = { at: Date.now(), list: all };
        return all;
      } catch (e) {
        return STUN_SERVERS;
      }
    }

    // Enlaces firmados de los archivos del chat. El bucket "chat" es privado:
    // sin este paso nadie ve la foto, y el enlace caduca en una hora.
    async function signChatFiles(paths) {
      const list = [...new Set((paths || []).filter(Boolean))];
      const map = {};
      if (!list.length) return map;
      try {
        const res = await sb.storage.from("chat").createSignedUrls(list, 3600);
        if (!res.error && Array.isArray(res.data)) {
          for (const d of res.data) if (d.signedUrl) map[d.path] = d.signedUrl;
        }
      } catch (e) { /* sin enlace: el mensaje muestra el hueco */ }
      return map;
    }

    async function uploadChatFile(file, scope) {
      if (!file) throw new Error(T("attach_failed"));
      if (file.size > 25 * 1024 * 1024) throw new Error(T("e_file_big", { mb: 25 }));
      const me = uid();
      let folder;
      if (scope && scope.conversationId) {
        folder = `g/${scope.conversationId}`;
      } else {
        const pair = [me, scope && scope.peerId].filter(Boolean).sort();
        if (pair.length < 2) throw new Error(T("attach_failed"));
        folder = `d/${pair[0]}_${pair[1]}`;
      }
      const ext = ((String(file.name || "").split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "")) || "bin";
      const path = `${folder}/${uuid()}.${ext}`;
      ok(await sb.storage.from("chat").upload(path, file, { contentType: file.type || undefined }));
      return {
        attachment_path: path,
        attachment_type: attachmentKind(file),
        attachment_name: String(file.name || "").slice(0, 200),
        attachment_mime: file.type || "",
        attachment_bytes: file.size,
      };
    }

    // Las historias restringidas viven en un bucket privado: se leen con
    // enlaces firmados de corta duración y RLS decide quién puede firmarlos.
    async function signStories(rows) {
      const list = rows.filter((r) => r && (r.storage_path || r.music?.audio_storage_path));
      if (!list.length) return rows.map((r) => (r ? { ...r, src: r.media_url } : r));
      const paths = [...new Set(list.flatMap((r) => [
        r.storage_path,
        r.music?.audio_storage_path,
      ]).filter(Boolean))];
      const map = new Map();
      try {
        const res = await sb.storage.from("stories").createSignedUrls(paths, 3600);
        if (!res.error && Array.isArray(res.data)) {
          for (const d of res.data) if (d.signedUrl) map.set(d.path, d.signedUrl);
        }
      } catch (e) { /* sin enlace: la historia no se muestra */ }
      return rows.map((r) => {
        if (!r) return r;
        const music = r.music && r.music.audio_storage_path
          ? { ...r.music, preview_url: map.get(r.music.audio_storage_path) || "" }
          : r.music;
        return {
          ...r,
          music,
          src: r.storage_path ? (map.get(r.storage_path) || "") : r.media_url,
        };
      });
    }

    // Foto del grupo: bucket privado "groups"; se firma para los miembros.
    async function signGroupAvatars(rows) {
      const list = (rows || []).filter((r) => r && r.avatar_path);
      if (!list.length) return rows || [];
      const paths = [...new Set(list.map((r) => r.avatar_path))];
      const map = new Map();
      try {
        const res = await sb.storage.from("groups").createSignedUrls(paths, 3600);
        if (!res.error && Array.isArray(res.data)) {
          for (const d of res.data) if (d.signedUrl) map.set(d.path, d.signedUrl);
        }
      } catch (e) { /* sin foto visible */ }
      return (rows || []).map((r) => (r && r.avatar_path
        ? { ...r, avatar_url: map.get(r.avatar_path) || "" }
        : r));
    }

    function musicMetadata(music) {
      if (!music) return null;
      const metadata = { ...music };
      delete metadata.upload_file;
      return metadata;
    }

    async function uploadStoryMusic(storyId, music) {
      const file = music && music.upload_file;
      if (!file) return musicMetadata(music);
      const audioFile = file.type.startsWith("audio/") ||
        /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i.test(file.name);
      if (!audioFile || file.size > 15 * 1024 * 1024) {
        throw new Error(T(file.size > 15 * 1024 * 1024 ? "music_upload_size" : "music_upload_type"));
      }
      const ext = ((file.name.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "")) || "audio";
      const path = `${storyId}/music.${ext}`;
      const result = await sb.storage.from("stories").upload(path, file, {
        contentType: file.type || undefined,
      });
      if (result.error) throw new Error(result.error.message);
      return { ...musicMetadata(music), audio_storage_path: path };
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
        // Con la función se puede comprobar sin sesión; el select directo se
        // queda como respaldo por si la función no está en la base.
        const rpcTaken = await sb.rpc("username_taken", { name: username });
        const taken = rpcTaken.error
          ? ok(await sb.from("profiles").select("id").eq("username", username).maybeSingle())
          : rpcTaken.data === true;
        if (taken) throw new Error(T("e_username_taken"));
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
        if (r.error?.code === "23505") throw new Error(T("e_username_taken"));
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
        if (isReel && media_type !== "video") throw new Error(T("e_reel_video"));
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
        if (!body) throw new Error(T("e_write_comment"));
        return ok(await sb.from("comments").insert({ post_id: postId, user_id: uid(), body }).select(COMMENT).single());
      },

      // ----- historias: audiencias, música y editor -----
      async createStory(opts) {
        const o = opts && typeof opts === "object" && !(opts instanceof File) ? opts : { file: opts };
        const { file, audience = "followers", music = null, overlays = [], audienceIds = [] } = o;
        const media_type = checkFile(file);
        const aud = ["public", "followers", "close_friends", "custom"].includes(audience) ? audience : "followers";
        const base = {
          user_id: uid(), media_type, audience: aud,
          music: musicMetadata(music), overlays: Array.isArray(overlays) ? overlays.slice(0, 40) : [],
        };
        if (aud === "public") {
          const media_url = await upload(file, "stories");
          const row = ok(await sb.from("stories").insert({ ...base, media_url }).select("id").single());
          if (music?.upload_file) {
            try {
              const savedMusic = await uploadStoryMusic(row.id, music);
              ok(await sb.from("stories").update({ music: savedMusic }).eq("id", row.id));
            } catch (error) {
              const musicExt = ((music.upload_file.name.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "")) || "audio";
              await sb.storage.from("stories").remove([`${row.id}/music.${musicExt}`]);
              await sb.from("stories").delete().eq("id", row.id);
              throw error;
            }
          }
          return row.id;
        }
        // Audiencia restringida: primero la fila (para el control de acceso),
        // luego el archivo en el bucket privado, luego la ruta.
        const row = ok(await sb.from("stories").insert({ ...base, media_url: "" }).select("id").single());
        const ext = ((file.name.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "")) || "bin";
        const path = `${row.id}/media.${ext}`;
        const up = await sb.storage.from("stories").upload(path, file, { contentType: file.type || undefined });
        if (up.error) {
          await sb.from("stories").delete().eq("id", row.id);
          throw new Error(up.error.message);
        }
        ok(await sb.from("stories").update({ storage_path: path }).eq("id", row.id));
        if (music?.upload_file) {
          try {
            const savedMusic = await uploadStoryMusic(row.id, music);
            ok(await sb.from("stories").update({ music: savedMusic }).eq("id", row.id));
          } catch (error) {
            const musicExt = ((music.upload_file.name.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "")) || "audio";
            await sb.storage.from("stories").remove([path, `${row.id}/music.${musicExt}`]);
            await sb.from("stories").delete().eq("id", row.id);
            throw error;
          }
        }
        if (aud === "custom" && audienceIds.length) {
          ok(await sb.from("story_audience").insert(
            audienceIds.filter((id) => id !== uid()).map((id) => ({ story_id: row.id, user_id: id }))));
        }
        return row.id;
      },
      async stories() {
        const ids = [uid(), ...(await followingIds())];
        const rows = ok(await sb.from("stories")
          .select(`id,user_id,media_url,storage_path,media_type,audience,overlays,music,created_at,expires_at,${author("stories")}`)
          .in("user_id", ids).gt("expires_at", new Date().toISOString()).order("created_at"));
        return groupStories(await signStories(rows), uid());
      },
      async myStories() {
        const rows = ok(await sb.from("stories")
          .select(`id,user_id,media_url,storage_path,media_type,audience,overlays,music,created_at,expires_at,${author("stories")}`)
          .eq("user_id", uid()).order("created_at", { ascending: false }).limit(200));
        return signStories(rows);
      },
      async deleteStory(id) {
        const r = ok(await sb.from("stories").select("storage_path,music").eq("id", id).eq("user_id", uid()).maybeSingle());
        const paths = [r?.storage_path, r?.music?.audio_storage_path].filter(Boolean);
        if (paths.length) await sb.storage.from("stories").remove(paths);
        ok(await sb.from("stories").delete().eq("id", id).eq("user_id", uid()));
      },
      async markStoryView(storyId) {
        const r = await sb.from("story_views").insert({ story_id: storyId, viewer_id: uid() });
        if (r.error && r.error.code !== "23505") return;
      },
      async storyViewers(storyId) {
        const rows = ok(await sb.from("story_views")
          .select("created_at,viewer:profiles!story_views_viewer_id_fkey(id,username,avatar_url)")
          .eq("story_id", storyId).order("created_at", { ascending: false }).limit(100));
        return rows.map((r) => r.viewer).filter(Boolean);
      },
      async reactStory(storyId, emoji) {
        const r = await sb.from("story_reactions")
          .upsert({ story_id: storyId, user_id: uid(), emoji }, { onConflict: "story_id,user_id" });
        if (r.error) throw new Error(r.error.message);
      },

      // ----- cerca de amigos -----
      async closeFriends() {
        const rows = ok(await sb.from("close_friends")
          .select("created_at,friend:profiles!close_friends_friend_id_fkey(id,username,full_name,avatar_url)")
          .eq("owner_id", uid()).order("created_at"));
        return rows.map((r) => r.friend).filter(Boolean);
      },
      async addCloseFriend(id) {
        const r = await sb.from("close_friends").insert({ owner_id: uid(), friend_id: id });
        if (r.error && r.error.code !== "23505") throw new Error(r.error.message);
      },
      async removeCloseFriend(id) {
        ok(await sb.from("close_friends").delete().eq("owner_id", uid()).eq("friend_id", id));
      },

      // ----- destacados -----
      async highlights(userId) {
        const rows = ok(await sb.from("story_highlights")
          .select("id,user_id,title,cover_story_id,position,created_at,cover:stories!story_highlights_cover_story_id_fkey(id,media_url,storage_path,media_type)")
          .eq("user_id", userId).order("position").order("created_at"));
        const signed = await signStories(rows.map((r) => r.cover).filter(Boolean));
        const byId = new Map(signed.map((s) => [s.id, s]));
        return rows.map((r) => ({ ...r, cover: r.cover ? (byId.get(r.cover.id) || r.cover) : null }));
      },
      async highlightStories(highlightId) {
        const rows = ok(await sb.from("highlight_items")
          .select(`position,story:stories!highlight_items_story_id_fkey(id,user_id,media_url,storage_path,media_type,audience,overlays,music,created_at,expires_at,${author("stories")})`)
          .eq("highlight_id", highlightId).order("position"));
        return signStories(rows.map((r) => r.story).filter(Boolean));
      },
      async createHighlight({ title, storyIds = [] }) {
        const last = ok(await sb.from("story_highlights").select("position").eq("user_id", uid())
          .order("position", { ascending: false }).limit(1));
        const h = ok(await sb.from("story_highlights").insert({
          user_id: uid(), title: String(title || "").slice(0, 40),
          cover_story_id: storyIds[0] || null, position: last.length ? Number(last[0].position) + 1 : 0,
        }).select("id").single());
        if (storyIds.length) {
          ok(await sb.from("highlight_items").insert(
            storyIds.map((sid, i) => ({ highlight_id: h.id, story_id: sid, position: i }))));
        }
        return h.id;
      },
      async addToHighlight(highlightId, storyIds) {
        const last = ok(await sb.from("highlight_items").select("position").eq("highlight_id", highlightId)
          .order("position", { ascending: false }).limit(1));
        let pos = last.length ? Number(last[0].position) + 1 : 0;
        const rows = storyIds.map((sid) => ({ highlight_id: highlightId, story_id: sid, position: pos++ }));
        const r = await sb.from("highlight_items").insert(rows);
        if (r.error && r.error.code !== "23505") throw new Error(r.error.message);
      },
      // Guarda una historia en un destacado: si ya existe uno con ese nombre se
      // añade ahí en vez de crear otro, y nunca repite la misma historia.
      async saveStoryHighlight({ title, storyIds = [] }) {
        const name = String(title || "").trim().slice(0, 40);
        if (!name) throw new Error(T("highlight_title"));
        const ids = [...new Set((storyIds || []).filter(Boolean))];
        const mine = ok(await sb.from("story_highlights").select("id,title").eq("user_id", uid()));
        const found = mine.find((h) => String(h.title || "").trim().toLowerCase() === name.toLowerCase());
        if (!found) {
          const id = await this.createHighlight({ title: name, storyIds: ids });
          return { id, created: true, added: ids.length };
        }
        const current = ok(await sb.from("highlight_items").select("story_id").eq("highlight_id", found.id));
        const have = new Set(current.map((r) => r.story_id));
        const fresh = ids.filter((sid) => !have.has(sid));
        if (fresh.length) await this.addToHighlight(found.id, fresh);
        return { id: found.id, created: false, added: fresh.length };
      },
      async removeFromHighlight(highlightId, storyId) {
        ok(await sb.from("highlight_items").delete().eq("highlight_id", highlightId).eq("story_id", storyId));
      },
      async renameHighlight(highlightId, title) {
        ok(await sb.from("story_highlights").update({ title: String(title || "").slice(0, 40) })
          .eq("id", highlightId).eq("user_id", uid()));
      },
      async deleteHighlight(highlightId) {
        ok(await sb.from("story_highlights").delete().eq("id", highlightId).eq("user_id", uid()));
      },
      async reorderHighlights(ids) {
        await Promise.all(ids.map((id, i) =>
          sb.from("story_highlights").update({ position: i }).eq("id", id).eq("user_id", uid())));
      },

      // ----- música con licencia -----
      async musicSearch(q) {
        q = clean(q);
        let b = sb.from("music_catalog")
          .select("id,provider,provider_track_id,title,artist,artwork_url,preview_url,start_seconds,duration_seconds,license,territories,lyrics,genre,mood")
          .limit(30);
        if (q) b = b.or(`title.ilike.%${q}%,artist.ilike.%${q}%,genre.ilike.%${q}%,mood.ilike.%${q}%`);
        return ok(await b);
      },
      // Sube un audio propio al bucket público "music-audio" y lo registra en
      // el catálogo. La función create_uploaded_track comprueba que el archivo
      // esté en la carpeta del usuario y que exista, así que la ficha solo se
      // crea cuando la subida terminó bien.
      async uploadCatalogAudio(file, meta = {}) {
        if (!file) throw new Error(T("music_upload_type"));
        const isAudio = (file.type || "").startsWith("audio/") ||
          (file.type || "").startsWith("video/") ||
          /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|mp4)$/i.test(file.name || "");
        if (!isAudio) throw new Error(T("music_upload_type"));
        if (file.size > 50 * 1024 * 1024) throw new Error(T("music_catalog_upload_size"));
        const ext = ((String(file.name || "").split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "")) || "mp3";
        const base = (String(file.name || "").replace(/\.[^.]+$/, "") || "audio")
          .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "audio";
        const path = `${uid()}/${Date.now()}-${base}.${ext}`;
        const up = await sb.storage.from("music-audio").upload(path, file, {
          contentType: file.type || undefined,
        });
        if (up.error) throw new Error(up.error.message);
        const res = await sb.rpc("create_uploaded_track", {
          p_path: path,
          p_title: clean(meta.title) || base,
          p_artist: clean(meta.artist) || "Audio propio",
        });
        if (res.error) throw new Error(res.error.message);
        return res.data;
      },
      // Spotify y YouTube: la búsqueda la hace la función music-search para no
      // llevar claves al navegador. Sin claves devuelve notConfigured y la app
      // ofrece pegar el enlace, que no necesita ninguna clave.
      async musicProvidersSearch(q) {
        const cfg = window.NEXA_CONFIG || {};
        try {
          const { data, error } = await sb.functions.invoke(cfg.MUSIC_FUNCTION || "music-search", {
            body: { q: String(q || "").slice(0, 80), limit: 10 },
          });
          if (error) {
            let payload = null;
            try { payload = error.context ? await error.context.json() : null; } catch (e) { payload = null; }
            if (payload && payload.error === "provider_not_configured") return { tracks: [], notConfigured: true };
            return { tracks: [], notConfigured: true };
          }
          return {
            tracks: Array.isArray(data && data.tracks) ? data.tracks : [],
            notConfigured: Boolean(data && data.notConfigured),
          };
        } catch (e) {
          return { tracks: [], notConfigured: true };
        }
      },

      async iceServers() { return iceServers(); },
      async signChatFiles(paths) { return signChatFiles(paths); },
      async uploadChatFile(file, scope) { return uploadChatFile(file, scope); },

      // ----- mensajes -----
      async conversations() {
        const me = uid();
        const rows = ok(await sb.from("messages").select("*")
          .is("conversation_id", null)
          .or(`sender_id.eq.${me},receiver_id.eq.${me}`).order("created_at", { ascending: false }).limit(300));
        return buildConversations(rows, me, async (ids) => ids.length ? ok(await sb.from("profiles").select(PROFILE).in("id", ids)) : []);
      },
      async messages(otherId) {
        const me = uid();
        return ok(await sb.from("messages").select("*")
          .or(`and(sender_id.eq.${me},receiver_id.eq.${otherId}),and(sender_id.eq.${otherId},receiver_id.eq.${me})`)
          .order("created_at").limit(500));
      },
      async sendMessage(otherId, body, attachment) {
        body = String(body || "").trim().slice(0, 2000);
        const att = cleanAttachment(attachment);
        if (!body && !att) throw new Error(T("e_write_message"));
        return ok(await sb.from("messages")
          .insert({ sender_id: uid(), receiver_id: otherId, body, ...(att || {}) })
          .select("*").single());
      },
      async editMessage(messageId, body) {
        body = String(body || "").trim().slice(0, 2000);
        if (!body) throw new Error(T("e_write_message"));
        return ok(await sb.from("messages").update({ body })
          .eq("id", messageId).eq("sender_id", uid())
          .select("*").single());
      },
      async deleteMessage(messageId) {
        const row = ok(await sb.from("messages").select("id,attachment_path")
          .eq("id", messageId).eq("sender_id", uid()).maybeSingle());
        if (!row) return false;
        if (row.attachment_path) {
          const result = await sb.storage.from("chat").remove([row.attachment_path]);
          if (result.error) throw new Error(translate(result.error.message));
        }
        ok(await sb.from("messages").delete().eq("id", messageId).eq("sender_id", uid()));
        return true;
      },
      async notes() {
        return ok(await sb.from("user_notes")
          .select("user_id,body,music,created_at,updated_at,expires_at,profile:profiles!user_notes_user_id_fkey(id,username,avatar_url)")
          .gt("expires_at", new Date().toISOString())
          .order("updated_at", { ascending: false }).limit(100));
      },
      async saveNote(body, music = null) {
        body = Array.from(String(body || "").trim()).slice(0, 60).join("");
        if (!body) throw new Error(T("note_empty"));
        return ok(await sb.from("user_notes").upsert({ user_id: uid(), body, music: musicMetadata(music) })
          .select("user_id,body,music,created_at,updated_at,expires_at").single());
      },
      async deleteNote() {
        ok(await sb.from("user_notes").delete().eq("user_id", uid()));
      },
      subscribePresence(cb) {
        const me = uid();
        const channel = sb.channel("nexa-presence", { config: { presence: { key: me } } });
        const publish = () => {
          const ids = new Set(Object.values(channel.presenceState())
            .flat().map((entry) => entry.user_id).filter(Boolean));
          cb(ids);
        };
        channel.on("presence", { event: "sync" }, publish)
          .on("presence", { event: "join" }, publish)
          .on("presence", { event: "leave" }, publish)
          .subscribe((status) => {
            if (status === "SUBSCRIBED") {
              channel.track({ user_id: me, active_at: new Date().toISOString() }).then(publish);
            }
          });
        return () => { sb.removeChannel(channel); };
      },
      subscribeNotes(cb) {
        const channel = sb.channel("notes-" + uid())
          .on("postgres_changes", { event: "*", schema: "public", table: "user_notes" }, cb)
          .subscribe((status) => {
            if (status === "SUBSCRIBED") cb({ eventType: "SYNC" });
          });
        return () => sb.removeChannel(channel);
      },
      async markRead(otherId) {
        ok(await sb.from("messages").update({ read_at: new Date().toISOString() })
          .eq("receiver_id", uid()).eq("sender_id", otherId).is("read_at", null));
      },
      // ----- grupos -----
      async groupConversations() {
        const me = uid();
        const mem = ok(await sb.from("conversation_members")
          .select("conversation_id,role,last_read_at,conversation:conversations!conversation_members_conversation_id_fkey(id,title,created_by,created_at,avatar_path)")
          .eq("user_id", me));
        const list = mem.filter((m) => m.conversation);
        if (!list.length) return [];
        const ids = list.map((m) => m.conversation_id);
        const [msgs, members] = await Promise.all([
          ok(await sb.from("messages").select("id,conversation_id,sender_id,body,created_at,attachment_path,attachment_type,attachment_name")
            .in("conversation_id", ids).order("created_at", { ascending: false }).limit(500)),
          ok(await sb.from("conversation_members").select("conversation_id,user_id").in("conversation_id", ids)),
        ]);
        const at = (v) => (v ? new Date(v).getTime() : 0);
        const people = new Map();
        for (const m of members) people.set(m.conversation_id, (people.get(m.conversation_id) || 0) + 1);
        return signGroupAvatars(list.map((m) => {
          const rows = msgs.filter((x) => x.conversation_id === m.conversation_id);
          return {
            id: m.conversation_id,
            title: m.conversation.title,
            created_by: m.conversation.created_by,
            avatar_path: m.conversation.avatar_path || null,
            role: m.role,
            last: rows[0] || null,
            unread: rows.filter((x) => x.sender_id !== me && at(x.created_at) > at(m.last_read_at)).length,
            members: people.get(m.conversation_id) || 1,
            at: rows[0] ? rows[0].created_at : m.conversation.created_at,
          };
        }).sort((a, b) => at(b.at) - at(a.at)));
      },
      async group(id) {
        const res = await sb.from("conversations").select("id,title,created_by,created_at,avatar_path").eq("id", id).maybeSingle();
        if (res.error) throw new Error(translate(res.error.message));
        if (!res.data) return null;
        const rows = ok(await sb.from("conversation_members")
          .select("user_id,role,last_read_at,profile:profiles!conversation_members_user_id_fkey(id,username,full_name,avatar_url)")
          .eq("conversation_id", id));
        const mine = rows.find((r) => r.user_id === uid());
        if (!mine) return null;
        const members = rows.filter((r) => r.profile)
          .map((r) => ({ ...r.profile, role: r.role }))
          .sort((a, b) => (a.role === "owner" ? -1 : 0) - (b.role === "owner" ? -1 : 0));
        const [signed] = await signGroupAvatars([res.data]);
        return { ...signed, members, myRole: mine.role };
      },
      // Solo el dueño puede cambiar la foto: sube al bucket privado y guarda la ruta.
      async updateGroupPhoto(id, file) {
        if (!file) throw new Error(T("group_photo_error"));
        if (!/^image\//.test(file.type || "")) throw new Error(T("e_only_media"));
        if (file.size > 8 * 1024 * 1024) throw new Error(T("e_file_big", { mb: 8 }));
        const ext = ((file.name.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "")) || "jpg";
        const path = `${id}/avatar.${ext}`;
        const current = await sb.from("conversations").select("avatar_path").eq("id", id).maybeSingle();
        const previous = current.data && current.data.avatar_path;
        const up = await sb.storage.from("groups").upload(path, file, {
          contentType: file.type || undefined, upsert: true,
        });
        if (up.error) throw new Error(up.error.message);
        ok(await sb.from("conversations").update({ avatar_path: path }).eq("id", id));
        if (previous && previous !== path) await sb.storage.from("groups").remove([previous]);
        const signed = await sb.storage.from("groups").createSignedUrl(path, 3600);
        return (signed.data && signed.data.signedUrl) || "";
      },
      async groupMessages(id) {
        return ok(await sb.from("messages")
          .select("id,body,created_at,edited_at,sender_id,conversation_id,attachment_path,attachment_type,attachment_name,attachment_mime,attachment_bytes,sender:profiles!messages_sender_id_fkey(id,username,avatar_url)")
          .eq("conversation_id", id).order("created_at").limit(500));
      },
      async sendGroupMessage(id, body, attachment) {
        body = String(body || "").trim().slice(0, 2000);
        const att = cleanAttachment(attachment);
        if (!body && !att) throw new Error(T("e_write_message"));
        return ok(await sb.from("messages")
          .insert({ sender_id: uid(), conversation_id: id, body, ...(att || {}) })
          .select("id,body,created_at,edited_at,sender_id,conversation_id,attachment_path,attachment_type,attachment_name,attachment_mime,attachment_bytes").single());
      },
      async markGroupRead(id) {
        ok(await sb.from("conversation_members").update({ last_read_at: new Date().toISOString() })
          .eq("conversation_id", id).eq("user_id", uid()));
      },
      async createGroup(title, memberIds) {
        title = String(title || "").trim().slice(0, 80);
        if (!title) throw new Error(T("e_group_title"));
        const ids = [...new Set((memberIds || []).filter((x) => x && x !== uid()))];
        if (!ids.length) throw new Error(T("e_group_members"));
        const conv = ok(await sb.from("conversations").insert({ title, created_by: uid() })
          .select("id,title,created_by,created_at").single());
        try {
          ok(await sb.from("conversation_members")
            .insert(ids.map((u) => ({ conversation_id: conv.id, user_id: u }))));
        } catch (e) {
          // Si no se pueden añadir los miembros, no dejamos un grupo vacío suelto.
          await sb.from("conversations").delete().eq("id", conv.id);
          throw e;
        }
        return conv;
      },
      async addGroupMembers(id, memberIds) {
        const ids = [...new Set((memberIds || []).filter(Boolean))];
        if (!ids.length) return [];
        return ok(await sb.from("conversation_members")
          .insert(ids.map((u) => ({ conversation_id: id, user_id: u }))));
      },
      async removeGroupMember(id, userId) {
        ok(await sb.from("conversation_members").delete()
          .eq("conversation_id", id).eq("user_id", userId));
      },
      async leaveGroup(id) {
        ok(await sb.from("conversation_members").delete()
          .eq("conversation_id", id).eq("user_id", uid()));
      },
      async renameGroup(id, title) {
        title = String(title || "").trim().slice(0, 80);
        if (!title) throw new Error(T("e_group_title"));
        return ok(await sb.from("conversations").update({ title }).eq("id", id)
          .select("id,title,created_by,created_at").single());
      },
      async deleteGroup(id) {
        ok(await sb.from("conversations").delete().eq("id", id));
      },
      subscribeGroups(ids, cb) {
        const list = [...new Set(ids || [])].slice(0, 40);
        if (!list.length) return () => {};
        const allowed = new Set(list);
        const channel = sb.channel("grp-" + uid())
          .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, (payload) => {
            const message = payload.new?.id ? payload.new : payload.old;
            if (message?.conversation_id && allowed.has(message.conversation_id)) {
              cb({ eventType: payload.eventType, message: payload.new, old: payload.old });
            }
          })
          .subscribe();
        return () => sb.removeChannel(channel);
      },

      subscribeMessages(cb) {
        const ch = sb.channel("dm-" + uid())
          .on("postgres_changes",
            { event: "*", schema: "public", table: "messages" },
            (payload) => {
              const message = payload.new?.id ? payload.new : payload.old;
              if (message && !message.conversation_id &&
                (message.sender_id === uid() || message.receiver_id === uid())) {
                cb({ eventType: payload.eventType, message: payload.new, old: payload.old });
              }
            })
          .subscribe();
        return () => sb.removeChannel(ch);
      },

      // ----- notificaciones -----
      async notifications() {
        return ok(await sb.from("notifications")
          .select("id,type,post_id,conversation_id,channel_id,created_at,read,actor:profiles!notifications_actor_id_fkey(id,username,avatar_url),conversation:conversations!notifications_conversation_id_fkey(id,title),channel:broadcast_channels!notifications_channel_id_fkey(id,name)")
          .eq("user_id", uid()).order("created_at", { ascending: false }).limit(50));
      },
      async markNotificationsRead() {
        ok(await sb.from("notifications").update({ read: true }).eq("user_id", uid()).eq("read", false));
      },
      async startDirectCall(calleeId) {
        const call = { id: uuid(), caller_id: uid(), callee_id: calleeId, status: "ringing", created_at: now(), ended_at: null };
        s.directCalls.push(call);
        await save();
        return call;
      },
      async directCall(id) { return s.directCalls.find((x) => x.id === id) || null; },
      async acceptDirectCall(id) {
        const call = s.directCalls.find((x) => x.id === id);
        if (call) { call.status = "active"; await save(); }
        return call || null;
      },
      async declineDirectCall(id) {
        const call = s.directCalls.find((x) => x.id === id);
        if (call) { call.status = "declined"; call.ended_at = now(); await save(); }
      },
      async endDirectCall(id) {
        const call = s.directCalls.find((x) => x.id === id);
        if (call) { call.status = "ended"; call.ended_at = now(); await save(); }
      },
      async sendDirectCallSignal(callId, kind, payload) {
        const sig = { id: uuid(), call_id: callId, sender_id: uid(), kind, payload: payload || {}, created_at: now() };
        s.directCallSignals.push(sig);
        await save();
        return sig;
      },
      async directCallSignals(callId) {
        return s.directCallSignals.filter((x) => x.call_id === callId).sort(byOld);
      },
      subscribeDirectCallSignals() { return () => {}; },
      subscribeIncomingCalls() { return () => {}; },
      async markMessageNotificationsRead(otherId) {
        await sb.from("notifications").update({ read: true })
          .eq("user_id", uid()).eq("read", false).eq("type", "message").eq("actor_id", otherId);
      },
      async markGroupNotificationsRead(id) {
        await sb.from("notifications").update({ read: true })
          .eq("user_id", uid()).eq("read", false).eq("conversation_id", id);
      },
      async markNotificationRead(id) {
        await sb.from("notifications").update({ read: true }).eq("id", id).eq("user_id", uid());
      },
      // ----- canales de difusión -----
      async channels() {
        const rows = ok(await sb.from("broadcast_channels")
          .select("id,owner_id,name,description,created_at,owner:profiles!broadcast_channels_owner_id_fkey(id,username,avatar_url)")
          .order("created_at", { ascending: false }).limit(40));
        if (!rows.length) return [];
        const mine = ok(await sb.from("broadcast_subscribers").select("channel_id").eq("user_id", uid()));
        const set = new Set(mine.map((x) => x.channel_id));
        return Promise.all(rows.map(async (c) => {
          const r = await sb.rpc("channel_subscriber_count", { ch: c.id });
          return { ...c, subscribed: set.has(c.id), isOwner: c.owner_id === uid(), subscribers: r.error ? 0 : Number(r.data) || 0 };
        }));
      },
      async channel(id) {
        const res = await sb.from("broadcast_channels")
          .select("id,owner_id,name,description,created_at,owner:profiles!broadcast_channels_owner_id_fkey(id,username,avatar_url)")
          .eq("id", id).maybeSingle();
        if (res.error) throw new Error(translate(res.error.message));
        if (!res.data) return null;
        const mine = await sb.from("broadcast_subscribers").select("channel_id")
          .eq("channel_id", id).eq("user_id", uid()).maybeSingle();
        const count = await sb.rpc("channel_subscriber_count", { ch: id });
        const isOwner = res.data.owner_id === uid();
        return { ...res.data, isOwner, subscribed: Boolean(mine.data), subscribers: count.error ? 0 : Number(count.data) || 0 };
      },
      async createChannel(name, description) {
        name = String(name || "").trim().slice(0, 60);
        if (!name) throw new Error(T("e_channel_name"));
        return ok(await sb.from("broadcast_channels")
          .insert({ owner_id: uid(), name, description: String(description || "").trim().slice(0, 300) })
          .select("id,owner_id,name,description,created_at").single());
      },
      async subscribeChannel(id) {
        ok(await sb.from("broadcast_subscribers").insert({ channel_id: id, user_id: uid() }).select("channel_id").single());
      },
      async unsubscribeChannel(id) {
        ok(await sb.from("broadcast_subscribers").delete().eq("channel_id", id).eq("user_id", uid()));
      },
      async channelPosts(id) {
        const res = await sb.from("broadcast_posts")
          .select("id,channel_id,author_id,body,created_at,publish_at,author:profiles!broadcast_posts_author_id_fkey(id,username,avatar_url)")
          .eq("channel_id", id).order("publish_at").limit(200);
        if (res.error) throw new Error(translate(res.error.message));
        return res.data || [];
      },
      async postToChannel(id, body, publishAt) {
        body = String(body || "").trim().slice(0, 2000);
        if (!body) throw new Error(T("e_write_message"));
        const row = { channel_id: id, author_id: uid(), body };
        if (publishAt) {
          const when = new Date(publishAt);
          if (isNaN(when.getTime())) throw new Error(T("e_publish_at"));
          row.publish_at = when.toISOString();
        }
        return ok(await sb.from("broadcast_posts")
          .insert(row).select("id,channel_id,author_id,body,created_at,publish_at").single());
      },
      async deleteChannelPost(id) {
        ok(await sb.from("broadcast_posts").delete().eq("id", id));
      },
      async publishDueChannelPosts() {
        const res = await sb.rpc("publish_due_channel_posts");
        if (res.error) return 0;
        return Number(res.data) || 0;
      },
      subscribeChannelPosts(channelId, cb) {
        const ch = sb.channel("chan-" + channelId)
          .on("postgres_changes",
            { event: "INSERT", schema: "public", table: "broadcast_posts", filter: `channel_id=eq.${channelId}` },
            (payload) => cb(payload.new))
          .subscribe();
        return () => sb.removeChannel(ch);
      },
      async markChannelNotificationsRead(id) {
        await sb.from("notifications").update({ read: true })
          .eq("user_id", uid()).eq("read", false).eq("channel_id", id);
      },
      async startDirectCall(calleeId) {
        return ok(await sb.from("direct_calls")
          .insert({ caller_id: uid(), callee_id: calleeId })
          .select("id,caller_id,callee_id,status,created_at").single());
      },
      async directCall(id) {
        const res = await sb.from("direct_calls")
          .select("id,caller_id,callee_id,status,created_at,ended_at").eq("id", id).maybeSingle();
        if (res.error) throw new Error(translate(res.error.message));
        return res.data;
      },
      async acceptDirectCall(id) {
        return ok(await sb.from("direct_calls").update({ status: "active" })
          .eq("id", id).select("id,caller_id,callee_id,status,created_at").single());
      },
      async declineDirectCall(id) {
        const res = await sb.from("direct_calls")
          .update({ status: "declined", ended_at: new Date().toISOString() }).eq("id", id);
        if (res.error) throw new Error(translate(res.error.message));
      },
      async endDirectCall(id) {
        await sb.from("direct_calls")
          .update({ status: "ended", ended_at: new Date().toISOString() }).eq("id", id);
      },
      async sendDirectCallSignal(callId, kind, payload) {
        return ok(await sb.from("direct_call_signals")
          .insert({ call_id: callId, sender_id: uid(), kind, payload: payload || {} })
          .select("id,call_id,sender_id,kind,payload,created_at").single());
      },
      async directCallSignals(callId) {
        const res = await sb.from("direct_call_signals")
          .select("id,call_id,sender_id,kind,payload,created_at")
          .eq("call_id", callId).order("created_at");
        if (res.error) throw new Error(translate(res.error.message));
        return res.data || [];
      },
      subscribeDirectCallSignals(callId, cb) {
        const ch = sb.channel("dcs-" + callId)
          .on("postgres_changes",
            { event: "INSERT", schema: "public", table: "direct_call_signals", filter: `call_id=eq.${callId}` },
            (payload) => cb(payload.new))
          .subscribe();
        return () => sb.removeChannel(ch);
      },
      subscribeIncomingCalls(cb) {
        const ch = sb.channel("dci-" + uid())
          .on("postgres_changes",
            { event: "INSERT", schema: "public", table: "direct_calls", filter: `callee_id=eq.${uid()}` },
            (payload) => cb(payload.new))
          .subscribe();
        return () => sb.removeChannel(ch);
      },
      subscribeNotifications(cb) {
        const ch = sb.channel("ntf-" + uid())
          .on("postgres_changes",
            { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${uid()}` },
            (payload) => cb(payload.new))
          .subscribe();
        return () => sb.removeChannel(ch);
      },

      // ----- llamadas de grupo -----
      async startGroupCall(conversationId) {
        const result = await sb.from("group_calls")
          .insert({ conversation_id: conversationId, started_by: uid() })
          .select("id,conversation_id,started_by,started_at,ended_at").single();
        if (result.error && result.error.code === "23505") {
          const active = await sb.from("group_calls")
            .select("id,conversation_id,started_by,started_at,ended_at")
            .eq("conversation_id", conversationId).is("ended_at", null)
            .order("started_at", { ascending: false }).limit(1).maybeSingle();
          if (!active.error && active.data) return active.data;
        }
        if (result.error) throw new Error(translate(result.error.message));
        return result.data;
      },
      async activeGroupCall(conversationId) {
        const res = await sb.from("group_calls")
          .select("id,conversation_id,started_by,started_at,ended_at")
          .eq("conversation_id", conversationId).is("ended_at", null)
          .order("started_at", { ascending: false }).limit(1).maybeSingle();
        if (res.error) throw new Error(translate(res.error.message));
        return res.data;
      },
      subscribeGroupCalls(conversationId, cb) {
        const channel = sb.channel("group-call-" + conversationId)
          .on("postgres_changes", {
            event: "*", schema: "public", table: "group_calls",
            filter: `conversation_id=eq.${conversationId}`,
          }, cb)
          .subscribe((status) => {
            if (status === "SUBSCRIBED") cb({ eventType: "SYNC" });
          });
        return () => sb.removeChannel(channel);
      },
      async endGroupCall(callId) {
        ok(await sb.from("group_calls").update({ ended_at: new Date().toISOString() }).eq("id", callId));
      },
      async sendCallSignal(callId, conversationId, kind, payload) {
        return ok(await sb.from("group_call_signals")
          .insert({ call_id: callId, conversation_id: conversationId, sender_id: uid(), kind, payload: payload || {} })
          .select("id,sender_id,kind,payload,created_at").single());
      },
      async callSignals(callId) {
        return ok(await sb.from("group_call_signals")
          .select("id,call_id,sender_id,kind,payload,created_at").eq("call_id", callId).order("id"));
      },
      subscribeCallSignals(conversationId, cb) {
        const ch = sb.channel("call-" + conversationId)
          .on("postgres_changes",
            { event: "INSERT", schema: "public", table: "group_call_signals", filter: `conversation_id=eq.${conversationId}` },
            (payload) => cb(payload.new))
          .subscribe();
        return () => sb.removeChannel(ch);
      },
      // ----- lives públicos -----
      // Cualquier persona con sesión puede ver y abrir un live: no se exige
      // amistad ni seguimiento, solo que el live esté activo.
      async startLive(title) {
        const name = Array.from(String(title || "").trim()).slice(0, 80).join("");
        if (!name) throw new Error(T("live_title_required"));
        return ok(await sb.from("lives").insert({ host_id: uid(), title: name })
          .select("id,host_id,title,status,created_at").single());
      },
      async activeLives() {
        return ok(await sb.from("lives")
          .select("id,host_id,title,status,created_at,host:profiles!lives_host_id_fkey(id,username,full_name,avatar_url)")
          .eq("status", "live").order("created_at", { ascending: false }).limit(30));
      },
      async live(id) {
        const res = await sb.from("lives")
          .select("id,host_id,title,status,created_at,host:profiles!lives_host_id_fkey(id,username,full_name,avatar_url)")
          .eq("id", id).maybeSingle();
        if (res.error) throw new Error(translate(res.error.message));
        return res.data || null;
      },
      async endLive(id) {
        ok(await sb.from("lives").update({ status: "ended", ended_at: new Date().toISOString() })
          .eq("id", id).eq("host_id", uid()));
      },
      async sendLiveSignal(liveId, kind, payload) {
        const r = await sb.from("live_signals").insert({ live_id: liveId, sender_id: uid(), kind, payload: payload || {} });
        if (r.error) throw new Error(r.error.message);
      },
      async liveSignals(liveId) {
        // Las señales más recientes son las útiles; se devuelven en orden de
        // llegada para procesarlas igual que el tiempo real.
        const rows = ok(await sb.from("live_signals").select("id,live_id,sender_id,kind,payload,created_at")
          .eq("live_id", liveId).order("created_at", { ascending: false }).limit(200));
        return rows.reverse();
      },
      subscribeLiveSignals(liveId, cb) {
        const ch = sb.channel("live-" + liveId)
          .on("postgres_changes",
            { event: "INSERT", schema: "public", table: "live_signals", filter: `live_id=eq.${liveId}` },
            (payload) => cb(payload.new))
          .subscribe();
        return () => sb.removeChannel(ch);
      },
      async unreadCounts() {
        const me = uid();
        const [notifications, messages, groups] = await Promise.all([
          count("notifications", (b) => b.eq("user_id", me).eq("read", false)),
          count("messages", (b) => b.eq("receiver_id", me).is("read_at", null)),
          sb.rpc("group_unread_count").then((r) => (r.error ? 0 : Number(r.data) || 0)).catch(() => 0),
        ]);
        return { notifications, messages: messages + groups };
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

  // Catálogo de música en modo demo: vacío por defecto. En la red real se
  // lee de la tabla music_catalog, que se llena con un proveedor licenciado.
  const DEMO_MUSIC = [];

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
    const groupListeners = new Set();
    const now = () => new Date().toISOString();
    const uid = () => { if (!me) throw new Error(T("e_login_first")); return me; };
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

    // Estado nuevo para historias con audiencia (compatible con datos previos).
    for (const k of ["closeFriends", "storyViews", "storyReactions", "storyAudience", "highlights", "highlightItems", "conversations", "conversationMembers", "calls", "callSignals", "channels", "channelSubscribers", "channelPosts", "directCalls", "directCallSignals", "notes"]) {
      if (!Array.isArray(s[k])) s[k] = [];
    }
    const canSeeStory = (st) => {
      if (st.user_id === me) return true;
      if (st.audience === "close_friends") {
        return s.closeFriends.some((c) => c.owner_id === st.user_id && c.friend_id === me);
      }
      if (st.audience === "custom") {
        return s.storyAudience.some((a) => a.story_id === st.id && a.user_id === me);
      }
      if (st.audience === "followers") return followingIds(st.user_id).includes(me);
      return true;
    };
    const isFollowing = (id) => s.follows.some((f) => f.follower_id === uid() && f.following_id === id);
    const notify = (to, type, post_id = null, conversation_id = null, channel_id = null) => {
      if (to === me) return;
      s.notifications.push({ id: uuid(), user_id: to, actor_id: me, type, post_id, conversation_id, channel_id, created_at: now(), read: false });
    };

    // Grupos (chats de más de dos personas).
    const groupById = (id) => s.conversations.find((c) => c.id === id) || null;
    const groupMembers = (id) => s.conversationMembers.filter((x) => x.conversation_id === id);
    const groupMsgs = (id) => s.messages.filter((x) => x.conversation_id === id).sort(byOld);
    const isMember = (id, who = uid()) => s.conversationMembers.some((x) => x.conversation_id === id && x.user_id === who);
    const emitGroup = (msg) => groupListeners.forEach((cb) => { try { cb(msg); } catch (e) { console.error(e); } });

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
        if (String(password || "").length < 6) throw new Error(T("password_short"));
        if (s.users.some((u) => u.email === email)) throw new Error(T("e_registered"));
        if (s.users.some((u) => u.username === username)) throw new Error(T("e_username_taken"));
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
        if (!u) throw new Error(T("e_login"));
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
          if (s.users.some((x) => x.username === p.username && x.id !== u.id)) throw new Error(T("e_username_taken"));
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
        if (isReel && media_type !== "video") throw new Error(T("e_reel_video"));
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
        if (!body) throw new Error(T("e_write_comment"));
        const c = { id: uuid(), post_id: postId, user_id: uid(), body, created_at: now() };
        s.comments.push(c);
        const p = s.posts.find((x) => x.id === postId);
        if (p) notify(p.user_id, "comment", postId);
        await save();
        return { ...c, author: author(c.user_id) };
      },

      async createStory(opts) {
        const o = opts && typeof opts === "object" && !(opts instanceof File) ? opts : { file: opts };
        const { file, audience = "followers", music = null, overlays = [], audienceIds = [] } = o;
        const media_type = checkFile(file, DEMO_MAX_MB);
        const id = uuid();
        const aud = ["public", "followers", "close_friends", "custom"].includes(audience) ? audience : "followers";
        const savedMusic = music ? { ...music } : null;
        if (savedMusic?.upload_file) {
          if (savedMusic.upload_file.size > 1024 * 1024) {
            throw new Error(T("music_upload_demo_size"));
          }
          savedMusic.preview_url = await fileToDataUrl(savedMusic.upload_file);
          delete savedMusic.upload_file;
        }
        s.stories.push({
          id, user_id: uid(), media_url: await fileToDataUrl(file), media_type,
          audience: aud, music: savedMusic, overlays: Array.isArray(overlays) ? overlays : [],
          created_at: now(), expires_at: new Date(Date.now() + DAY).toISOString(),
        });
        if (aud === "custom" && audienceIds.length) {
          s.storyAudience.push(...audienceIds.map((uid2) => ({ story_id: id, user_id: uid2 })));
        }
        await save();
        return id;
      },
      async stories() {
        const ids = new Set([uid(), ...followingIds()]);
        const t = now();
        const rows = s.stories
          .filter((x) => ids.has(x.user_id) && x.expires_at > t && canSeeStory(x))
          .sort(byOld)
          .map((x) => ({ ...x, src: x.media_url, author: author(x.user_id) }));
        return groupStories(rows, me);
      },
      async myStories() {
        return s.stories.filter((x) => x.user_id === uid()).sort(byNew)
          .map((x) => ({ ...x, src: x.media_url, author: author(x.user_id) }));
      },
      async deleteStory(id) {
        s.stories = s.stories.filter((x) => !(x.id === id && x.user_id === uid()));
        s.storyViews = s.storyViews.filter((v) => v.story_id !== id);
        s.highlightItems = s.highlightItems.filter((i) => i.story_id !== id);
        await save();
      },
      async markStoryView(id) {
        if (!s.storyViews.some((v) => v.story_id === id && v.viewer_id === me)) {
          s.storyViews.push({ story_id: id, viewer_id: me, created_at: now() });
          await save();
        }
      },
      async storyViewers(id) {
        return s.storyViews.filter((v) => v.story_id === id).map((v) => pub(findUser(v.viewer_id))).filter(Boolean);
      },
      async reactStory(id, emoji) {
        const found = s.storyReactions.find((r) => r.story_id === id && r.user_id === me);
        if (found) found.emoji = emoji;
        else s.storyReactions.push({ story_id: id, user_id: me, emoji, created_at: now() });
        const st = s.stories.find((x) => x.id === id);
        if (st && st.user_id !== me) {
          s.notifications.push({ id: uuid(), user_id: st.user_id, actor_id: me, type: "story_reaction", post_id: null, created_at: now(), read: false });
        }
        await save();
      },

      async closeFriends() {
        return s.closeFriends.filter((c) => c.owner_id === me).map((c) => pub(findUser(c.friend_id))).filter(Boolean);
      },
      async addCloseFriend(id) {
        if (id === uid() || s.closeFriends.some((c) => c.owner_id === me && c.friend_id === id)) return;
        s.closeFriends.push({ owner_id: me, friend_id: id, created_at: now() });
        await save();
      },
      async removeCloseFriend(id) {
        s.closeFriends = s.closeFriends.filter((c) => !(c.owner_id === me && c.friend_id === id));
        await save();
      },

      async highlights(userId) {
        return s.highlights.filter((h) => h.user_id === userId).sort((a, b) => a.position - b.position)
          .map((h) => {
            const cover = s.stories.find((x) => x.id === h.cover_story_id);
            return { ...h, cover: cover ? { ...cover, src: cover.media_url } : null };
          });
      },
      async highlightStories(highlightId) {
        const items = s.highlightItems.filter((i) => i.highlight_id === highlightId).sort((a, b) => a.position - b.position);
        return items.map((i) => s.stories.find((x) => x.id === i.story_id)).filter((x) => x && canSeeStory(x))
          .map((x) => ({ ...x, src: x.media_url, author: author(x.user_id) }));
      },
      async createHighlight({ title, storyIds = [] }) {
        const mine = s.highlights.filter((h) => h.user_id === me);
        const id = uuid();
        s.highlights.push({ id, user_id: me, title: String(title || "").slice(0, 40), cover_story_id: storyIds[0] || null,
          position: mine.length, created_at: now() });
        storyIds.forEach((sid, i) => s.highlightItems.push({ highlight_id: id, story_id: sid, position: i }));
        await save();
        return id;
      },
      async addToHighlight(highlightId, storyIds) {
        const existing = s.highlightItems.filter((i) => i.highlight_id === highlightId);
        let pos = existing.length;
        storyIds.forEach((sid) => {
          if (!existing.some((i) => i.story_id === sid)) {
            s.highlightItems.push({ highlight_id: highlightId, story_id: sid, position: pos++ });
          }
        });
        await save();
      },
      async saveStoryHighlight({ title, storyIds = [] }) {
        const name = String(title || "").trim().slice(0, 40);
        if (!name) throw new Error(T("highlight_title"));
        const ids = [...new Set((storyIds || []).filter(Boolean))];
        const found = s.highlights.find((h) => h.user_id === me
          && String(h.title || "").trim().toLowerCase() === name.toLowerCase());
        if (!found) {
          const id = await this.createHighlight({ title: name, storyIds: ids });
          return { id, created: true, added: ids.length };
        }
        const have = new Set(s.highlightItems.filter((i) => i.highlight_id === found.id).map((i) => i.story_id));
        const fresh = ids.filter((sid) => !have.has(sid));
        if (fresh.length) await this.addToHighlight(found.id, fresh);
        return { id: found.id, created: false, added: fresh.length };
      },
      async removeFromHighlight(highlightId, storyId) {
        s.highlightItems = s.highlightItems.filter((i) => !(i.highlight_id === highlightId && i.story_id === storyId));
        await save();
      },
      async renameHighlight(highlightId, title) {
        const h = s.highlights.find((x) => x.id === highlightId && x.user_id === me);
        if (h) { h.title = String(title || "").slice(0, 40); await save(); }
      },
      async deleteHighlight(highlightId) {
        s.highlights = s.highlights.filter((h) => !(h.id === highlightId && h.user_id === me));
        s.highlightItems = s.highlightItems.filter((i) => i.highlight_id !== highlightId);
        await save();
      },
      async reorderHighlights(ids) {
        ids.forEach((id, i) => {
          const h = s.highlights.find((x) => x.id === id && x.user_id === me);
          if (h) h.position = i;
        });
        await save();
      },
      async musicSearch(q) {
        q = String(q || "").trim().toLowerCase();
        return DEMO_MUSIC.filter((m) => !q || `${m.title} ${m.artist}`.toLowerCase().includes(q));
      },

      // En modo demo no hay función de música ni TURN: se avisa en la interfaz
      // y las llamadas usan STUN.
      async musicProvidersSearch() { return { tracks: [], notConfigured: true }; },
      async iceServers() {
        const cfg = window.NEXA_CONFIG || {};
        return Array.isArray(cfg.ICE_SERVERS) && cfg.ICE_SERVERS.length ? cfg.ICE_SERVERS : STUN_SERVERS;
      },

      async notes() {
        const t = now();
        return s.notes.filter((n) => n.expires_at > t && (
          n.user_id === uid() || followingIds().includes(n.user_id)
        )).sort(byNew).map((n) => ({ ...n, profile: pub(findUser(n.user_id)) }));
      },
      async saveNote(body, music = null) {
        body = Array.from(String(body || "").trim()).slice(0, 60).join("");
        if (!body) throw new Error(T("note_empty"));
        const note = { user_id: uid(), body, music: musicMetadata(music), created_at: now(), updated_at: now(), expires_at: new Date(Date.now() + DAY).toISOString() };
        const i = s.notes.findIndex((n) => n.user_id === uid());
        if (i >= 0) s.notes[i] = note;
        else s.notes.push(note);
        await save();
        return { ...note, profile: pub(findUser(uid())) };
      },
      async deleteNote() {
        s.notes = s.notes.filter((n) => n.user_id !== uid());
        await save();
      },
      subscribePresence(cb) {
        cb(new Set([uid()]));
        return () => {};
      },
      subscribeNotes() { return () => {}; },
      async conversations() {
        const m = uid();
        const rows = s.messages.filter((x) => !x.conversation_id && (x.sender_id === m || x.receiver_id === m)).sort(byNew);
        return buildConversations(rows, m, async (ids) => ids.map(findUser).filter(Boolean).map(pub));
      },
      async messages(otherId) {
        const m = uid();
        return s.messages.filter((x) => (x.sender_id === m && x.receiver_id === otherId) || (x.sender_id === otherId && x.receiver_id === m)).sort(byOld);
      },
      async sendMessage(otherId, body) {
        body = String(body || "").trim().slice(0, 2000);
        if (!body) throw new Error(T("e_write_message"));
        if (!findUser(otherId)) throw new Error(T("e_account_missing"));
        const msg = { id: uuid(), sender_id: uid(), receiver_id: otherId, body, created_at: now(), read_at: null };
        s.messages.push(msg);
        notify(otherId, "message");
        await save();
        if (SEED_IDS.includes(otherId)) autoReply(otherId, me);
        return msg;
      },
      async editMessage(messageId, body) {
        body = String(body || "").trim().slice(0, 2000);
        if (!body) throw new Error(T("e_write_message"));
        const msg = s.messages.find((x) => x.id === messageId && x.sender_id === uid());
        if (!msg) throw new Error(T("e_message_missing"));
        msg.body = body;
        msg.edited_at = now();
        await save();
        return msg;
      },
      async deleteMessage(messageId) {
        const msg = s.messages.find((x) => x.id === messageId && x.sender_id === uid());
        if (!msg) return false;
        s.messages = s.messages.filter((x) => x !== msg);
        await save();
        return true;
      },
      async markRead(otherId) {
        const m = uid();
        let changed = false;
        for (const x of s.messages) {
          if (x.receiver_id === m && x.sender_id === otherId && !x.read_at) { x.read_at = now(); changed = true; }
        }
        if (changed) await save();
      },
      // ----- grupos -----
      async groupConversations() {
        const m = uid();
        const at = (v) => (v ? new Date(v).getTime() : 0);
        return s.conversationMembers.filter((x) => x.user_id === m).map((mem) => {
          const c = groupById(mem.conversation_id);
          if (!c) return null;
          const rows = groupMsgs(c.id);
          const last = rows.length ? rows[rows.length - 1] : null;
          return {
            id: c.id, title: c.title, created_by: c.created_by, role: mem.role, last,
            unread: rows.filter((x) => x.sender_id !== m && at(x.created_at) > at(mem.last_read_at)).length,
            members: groupMembers(c.id).length,
            at: last ? last.created_at : c.created_at,
          };
        }).filter(Boolean).sort((a, b) => at(b.at) - at(a.at));
      },
      async group(id) {
        const c = groupById(id);
        if (!c || !isMember(id)) return null;
        const mine = groupMembers(id).find((x) => x.user_id === uid());
        const members = groupMembers(id).map((x) => {
          const u = findUser(x.user_id);
          return u ? { id: u.id, username: u.username, full_name: u.full_name || "", avatar_url: u.avatar_url || "", role: x.role } : null;
        }).filter(Boolean).sort((a, b) => (a.role === "owner" ? -1 : 0) - (b.role === "owner" ? -1 : 0));
        return { ...c, members, myRole: mine ? mine.role : null };
      },
      async groupMessages(id) {
        return groupMsgs(id).map((x) => ({ ...x, sender: author(x.sender_id) }));
      },
      async sendGroupMessage(id, body) {
        body = String(body || "").trim().slice(0, 2000);
        if (!body) throw new Error(T("e_write_message"));
        if (!isMember(id)) throw new Error(T("e_not_member"));
        const msg = { id: uuid(), sender_id: uid(), receiver_id: null, conversation_id: id, body, created_at: now(), read_at: null };
        s.messages.push(msg);
        for (const m of groupMembers(id)) if (m.user_id !== msg.sender_id) notify(m.user_id, "group_message", null, id);
        await save();
        emitGroup(msg);
        return { ...msg, sender: author(msg.sender_id) };
      },
      async markGroupRead(id) {
        const mem = s.conversationMembers.find((x) => x.conversation_id === id && x.user_id === uid());
        if (!mem) return;
        mem.last_read_at = now();
        await save();
      },
      async createGroup(title, memberIds) {
        title = String(title || "").trim().slice(0, 80);
        if (!title) throw new Error(T("e_group_title"));
        const ids = [...new Set((memberIds || []).filter((x) => x && x !== uid()))];
        if (!ids.length) throw new Error(T("e_group_members"));
        const c = { id: uuid(), kind: "group", title, created_by: uid(), created_at: now() };
        s.conversations.push(c);
        s.conversationMembers.push({ conversation_id: c.id, user_id: uid(), role: "owner", joined_at: now(), last_read_at: now() });
        for (const u of ids) s.conversationMembers.push({ conversation_id: c.id, user_id: u, role: "member", joined_at: now(), last_read_at: now() });
        for (const u of ids) notify(u, "group_added", null, c.id);
        await save();
        return c;
      },
      async addGroupMembers(id, memberIds) {
        const ids = [...new Set((memberIds || []).filter(Boolean))];
        for (const u of ids) {
          if (isMember(id, u)) continue;
          s.conversationMembers.push({ conversation_id: id, user_id: u, role: "member", joined_at: now(), last_read_at: now() });
          notify(u, "group_added", null, id);
        }
        await save();
        return [];
      },
      async removeGroupMember(id, userId) {
        s.conversationMembers = s.conversationMembers.filter((x) => !(x.conversation_id === id && x.user_id === userId));
        await save();
      },
      async leaveGroup(id) {
        s.conversationMembers = s.conversationMembers.filter((x) => !(x.conversation_id === id && x.user_id === uid()));
        await save();
      },
      async renameGroup(id, title) {
        title = String(title || "").trim().slice(0, 80);
        if (!title) throw new Error(T("e_group_title"));
        const c = groupById(id);
        if (!c) throw new Error(T("e_group_gone"));
        c.title = title;
        await save();
        return c;
      },
      async updateGroupPhoto(id, file) {
        const c = groupById(id);
        if (!c) throw new Error(T("e_group_gone"));
        if (!file || !/^image\//.test(file.type || "")) throw new Error(T("e_only_media"));
        // En demo la foto se guarda en el navegador: se limita el tamaño.
        if (file.size > 1024 * 1024) throw new Error(T("e_file_big", { mb: 1 }));
        const url = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error(T("group_photo_error")));
          reader.readAsDataURL(file);
        });
        c.avatar_url = url;
        await save();
        return url;
      },
      async deleteGroup(id) {
        s.conversations = s.conversations.filter((c) => c.id !== id);
        s.conversationMembers = s.conversationMembers.filter((x) => x.conversation_id !== id);
        s.messages = s.messages.filter((x) => x.conversation_id !== id);
        await save();
      },
      subscribeGroups(ids, cb) {
        const list = new Set(ids || []);
        const fn = (m) => { if (m.conversation_id && list.has(m.conversation_id)) cb({ eventType: "INSERT", message: m, old: null }); };
        groupListeners.add(fn);
        return () => groupListeners.delete(fn);
      },
      subscribeMessages(cb) {
        const fn = (m) => cb({ eventType: "INSERT", message: m, old: null });
        listeners.add(fn);
        return () => listeners.delete(fn);
      },

      async notifications() {
        return s.notifications.filter((n) => n.user_id === uid()).sort(byNew).slice(0, 50)
          .map((n) => ({
            ...n, actor: author(n.actor_id),
            conversation: n.conversation_id ? groupById(n.conversation_id) : null,
            channel: n.channel_id ? (s.channels.find((c) => c.id === n.channel_id) || null) : null,
          }));
      },
      async markNotificationRead(id) {
        const n = s.notifications.find((x) => x.id === id && x.user_id === uid());
        if (n && !n.read) { n.read = true; await save(); }
      },

      // ----- canales de difusión -----
      async channels() {
        return s.channels.slice().sort(byNew).map((c) => ({
          ...c, owner: pub(findUser(c.owner_id)),
          subscribed: s.channelSubscribers.some((x) => x.channel_id === c.id && x.user_id === uid()),
          isOwner: c.owner_id === uid(),
          subscribers: s.channelSubscribers.filter((x) => x.channel_id === c.id).length,
        }));
      },
      async channel(id) {
        const c = s.channels.find((x) => x.id === id);
        if (!c) return null;
        return {
          ...c, owner: pub(findUser(c.owner_id)),
          subscribed: s.channelSubscribers.some((x) => x.channel_id === id && x.user_id === uid()),
          isOwner: c.owner_id === uid(),
          subscribers: s.channelSubscribers.filter((x) => x.channel_id === id).length,
        };
      },
      async createChannel(name, description) {
        name = String(name || "").trim().slice(0, 60);
        if (!name) throw new Error(T("e_channel_name"));
        const c = { id: uuid(), owner_id: uid(), name, description: String(description || "").trim().slice(0, 300), created_at: now() };
        s.channels.push(c);
        await save();
        return c;
      },
      async subscribeChannel(id) {
        if (!s.channels.some((c) => c.id === id)) throw new Error(T("channel_missing"));
        if (!s.channelSubscribers.some((x) => x.channel_id === id && x.user_id === uid())) {
          s.channelSubscribers.push({ channel_id: id, user_id: uid(), subscribed_at: now() });
          await save();
        }
      },
      async unsubscribeChannel(id) {
        s.channelSubscribers = s.channelSubscribers.filter((x) => !(x.channel_id === id && x.user_id === uid()));
        await save();
      },
      async channelPosts(id) {
        const c = s.channels.find((x) => x.id === id);
        if (!c) return [];
        const owner = c.owner_id === uid();
        const subscribed = s.channelSubscribers.some((x) => x.channel_id === id && x.user_id === uid());
        if (!owner && !subscribed) return [];
        return s.channelPosts
          .filter((x) => x.channel_id === id && (owner || (x.publish_at || x.created_at) <= now()))
          .sort((a, b) => String(a.publish_at || a.created_at).localeCompare(String(b.publish_at || b.created_at)))
          .map((x) => ({ ...x, author: author(x.author_id) }));
      },
      async postToChannel(id, body, publishAt) {
        body = String(body || "").trim().slice(0, 2000);
        if (!body) throw new Error(T("e_write_message"));
        const c = s.channels.find((x) => x.id === id);
        if (!c) throw new Error(T("channel_missing"));
        if (c.owner_id !== uid()) throw new Error(T("e_channel_owner"));
        let when = now();
        if (publishAt) {
          const d = new Date(publishAt);
          if (isNaN(d.getTime())) throw new Error(T("e_publish_at"));
          when = d.toISOString();
        }
        const post = { id: uuid(), channel_id: id, author_id: uid(), body, created_at: now(), publish_at: when };
        s.channelPosts.push(post);
        if (when <= now()) {
          for (const sub of s.channelSubscribers.filter((x) => x.channel_id === id)) notify(sub.user_id, "channel_post", null, null, id);
        }
        await save();
        return post;
      },
      async deleteChannelPost(id) {
        const post = s.channelPosts.find((x) => x.id === id);
        if (!post) return;
        const c = s.channels.find((x) => x.id === post.channel_id);
        if (!c || c.owner_id !== uid()) throw new Error(T("e_channel_owner"));
        s.channelPosts = s.channelPosts.filter((x) => x.id !== id);
        await save();
      },
      async publishDueChannelPosts() {
        let n = 0;
        for (const post of s.channelPosts) {
          if (post.notified) continue;
          if ((post.publish_at || post.created_at) > now()) continue;
          post.notified = true;
          for (const sub of s.channelSubscribers.filter((x) => x.channel_id === post.channel_id)) {
            notify(sub.user_id, "channel_post", null, null, post.channel_id);
          }
          n++;
        }
        if (n) await save();
        return n;
      },
      subscribeChannelPosts() { return () => {}; },
      async markChannelNotificationsRead(id) {
        let changed = false;
        for (const n of s.notifications) {
          if (n.user_id === uid() && !n.read && n.channel_id === id) { n.read = true; changed = true; }
        }
        if (changed) await save();
      },
      async markMessageNotificationsRead(otherId) {
        let changed = false;
        for (const n of s.notifications) {
          if (n.user_id === uid() && !n.read && n.type === "message" && n.actor_id === otherId) { n.read = true; changed = true; }
        }
        if (changed) await save();
      },
      async markGroupNotificationsRead(id) {
        let changed = false;
        for (const n of s.notifications) {
          if (n.user_id === uid() && !n.read && n.conversation_id === id) { n.read = true; changed = true; }
        }
        if (changed) await save();
      },
      subscribeNotifications() { return () => {}; },

      // ----- llamadas de grupo -----
      async startGroupCall(conversationId) {
        if (!isMember(conversationId)) throw new Error(T("e_not_member"));
        const call = { id: uuid(), conversation_id: conversationId, started_by: uid(), started_at: now(), ended_at: null };
        s.calls.push(call);
        for (const m of groupMembers(conversationId)) if (m.user_id !== call.started_by) notify(m.user_id, "group_call", null, conversationId);
        await save();
        return call;
      },
      async activeGroupCall(conversationId) {
        const rows = s.calls.filter((c) => c.conversation_id === conversationId && !c.ended_at);
        return rows.length ? rows[rows.length - 1] : null;
      },
      subscribeGroupCalls() { return () => {}; },
      async endGroupCall(callId) {
        const c = s.calls.find((x) => x.id === callId);
        if (c && !c.ended_at) { c.ended_at = now(); await save(); }
      },
      async sendCallSignal(callId, conversationId, kind, payload) {
        const sig = { id: s.callSignals.length + 1, call_id: callId, conversation_id: conversationId, sender_id: uid(), kind, payload: payload || {}, created_at: now() };
        s.callSignals.push(sig);
        await save();
        return sig;
      },
      async callSignals(callId) {
        return s.callSignals.filter((x) => x.call_id === callId);
      },
      subscribeCallSignals() { return () => {}; },
      async startLive(title) {
        const name = Array.from(String(title || "").trim()).slice(0, 80).join("");
        if (!name) throw new Error(T("live_title_required"));
        s.lives = s.lives || [];
        const row = { id: uuid(), host_id: uid(), title: name, status: "live", created_at: now(), ended_at: null };
        s.lives.push(row);
        await save();
        return { ...row, host: pub(findUser(uid())) };
      },
      async activeLives() {
        s.lives = s.lives || [];
        return s.lives.filter((x) => x.status === "live")
          .map((x) => ({ ...x, host: pub(findUser(x.host_id)) }))
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      },
      async live(id) {
        s.lives = s.lives || [];
        const row = s.lives.find((x) => x.id === id);
        return row ? { ...row, host: pub(findUser(row.host_id)) } : null;
      },
      async endLive(id) {
        s.lives = s.lives || [];
        const row = s.lives.find((x) => x.id === id && x.host_id === uid());
        if (row) { row.status = "ended"; row.ended_at = now(); await save(); }
      },
      async sendLiveSignal(liveId, kind, payload) {
        s.liveSignals = s.liveSignals || [];
        s.liveSignals.push({ id: uuid(), live_id: liveId, sender_id: uid(), kind, payload: payload || {}, created_at: now() });
        await save();
      },
      async liveSignals(liveId) {
        s.liveSignals = s.liveSignals || [];
        return s.liveSignals.filter((x) => x.live_id === liveId);
      },
      subscribeLiveSignals() { return () => {}; },
      async markNotificationsRead() {
        let changed = false;
        for (const n of s.notifications) if (n.user_id === uid() && !n.read) { n.read = true; changed = true; }
        if (changed) await save();
      },
      async unreadCounts() {
        const m = uid();
        const at = (v) => (v ? new Date(v).getTime() : 0);
        const groupUnread = s.conversationMembers.filter((x) => x.user_id === m).reduce((n, mem) =>
          n + s.messages.filter((x) => x.conversation_id === mem.conversation_id && x.sender_id !== m
            && at(x.created_at) > at(mem.last_read_at)).length, 0);
        return {
          notifications: s.notifications.filter((n) => n.user_id === m && !n.read).length,
          messages: s.messages.filter((x) => x.receiver_id === m && !x.read_at).length + groupUnread,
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
