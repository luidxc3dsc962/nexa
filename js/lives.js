/*
 * NEXA — lives públicos.
 *
 * WebRTC con señalización por Supabase Realtime: cada señal es una fila de
 * live_signals. Cualquier persona con sesión puede entrar a un live.
 *
 * Quien transmite publica cámara y micrófono. Quien entra recibe el video y
 * puede comentar en el chat, invitar (compartir enlace) y pedir unirse. Si el
 * anfitrión acepta, esa persona publica cámara y micrófono (live de dos) y el
 * anfitrión reenvía su video al resto. Los comentarios son señales "chat".
 */
(() => {
  "use strict";

  const PRESENCE_TTL = 45000;
  const PRESENCE_SWEEP = 10000;
  const MAX_CHAT = 100;

  const FALLBACK_ICE = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ];

  const node = (tag, cls, html) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  };

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function icon(name) {
    const paths = {
      mic: '<circle cx="12" cy="8" r="3.4"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
      mic_off: '<path d="M4 4l16 16"/><path d="M9 9v-.5a3 3 0 0 1 5.6-1.5M15 12.5V15a3 3 0 0 1-5.2 2.1"/><path d="M5.5 11a6.5 6.5 0 0 0 9.4 5.8M18.5 11a6.5 6.5 0 0 1-.6 2.7"/>',
      cam: '<rect x="3" y="6" width="12" height="12" rx="3"/><path d="m15 11 6-3.5v9L15 13z"/>',
      cam_off: '<path d="M4 4l16 16"/><path d="M3 9v6a3 3 0 0 0 3 3h6a3 3 0 0 0 2.5-1.3"/><path d="M15 12.6V9a3 3 0 0 0-3-3H8M21 8.5 15 12v3l6 3.5z"/>',
      close: '<path d="M6 6l12 12M18 6 6 18"/>',
    };
    return `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || ""}</svg>`;
  }

  function injectStyles() {
    if (document.getElementById("nexa-live-extra-css")) return;
    const s = document.createElement("style");
    s.id = "nexa-live-extra-css";
    s.textContent = `
      .live-stage { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 6px; }
      .live-chat { display: grid; gap: 6px; padding: 8px 12px; border-top: 1px solid rgba(255,255,255,.12); }
      .live-chat-list { max-height: 150px; overflow-y: auto; display: grid; gap: 4px; font-size: 14px; }
      .live-chat-list p { margin: 0; word-break: break-word; }
      .live-chat-list b { margin-right: 6px; }
      .live-chat-form { display: flex; gap: 6px; }
      .live-chat-form input { flex: 1; min-width: 0; padding: 8px 10px; border-radius: 10px; border: 1px solid rgba(255,255,255,.2); background: rgba(255,255,255,.08); color: inherit; }
      .live-request { display: flex; gap: 8px; align-items: center; justify-content: center; flex-wrap: wrap; padding: 8px 12px; }
      .live-actions { flex-wrap: wrap; }
    `;
    document.head.appendChild(s);
  }

  function start(ctx) {
    if (window.__nexaLive) window.__nexaLive.close();
    injectStyles();
    const { api, me, live, t, toast, onEnd } = ctx;
    const isHost = live.host_id === me.id;
    const hostName = (live.host && live.host.username) || t("someone");
    const tx = (key, fb) => {
      try { const r = t(key); if (r && r !== key) return r; } catch (e) { /* sin traducción */ }
      return fb;
    };

    const state = {
      local: null,
      peers: new Map(),
      seen: new Set(),
      unsub: null,
      poll: null,
      closed: false,
      audio: true,
      video: true,
      retry: new Map(),
      joinTimer: null,
      beat: null,
      sweep: null,
      lastSeen: new Map(),
      guest: null,
      isGuest: false,
      requested: false,
      soundOn: false,
      forwardTimer: null,
    };
    const peerName = new Map();
    const streamNames = new Map();
    state.earlyIce = new Map();

    const iceReady = (async () => {
      const cfg = window.NEXA_CONFIG || {};
      if (Array.isArray(cfg.ICE_SERVERS) && cfg.ICE_SERVERS.length) return cfg.ICE_SERVERS;
      if (typeof api.iceServers === "function") {
        try {
          const list = await api.iceServers();
          return (Array.isArray(list) && list.length) ? list : FALLBACK_ICE;
        } catch (e) { return FALLBACK_ICE; }
      }
      return FALLBACK_ICE;
    })();

    const overlay = node("div", "live-overlay");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.innerHTML = `
      <div class="live-box">
        <header class="live-head">
          <span class="live-flag">${t("live")}</span>
          <div class="live-meta"><strong>${esc(live.title || t("live"))}</strong>
            <span class="muted small">${esc(hostName)} · <span data-live-count>${esc(t("live_connecting"))}</span></span>
            <span class="muted small" data-live-watchers></span></div>
          <button type="button" class="btn small" data-live-invite>${esc(tx("live_invite", "Invitar"))}</button>
          <button type="button" class="icon-btn" data-live-close aria-label="${esc(t("close"))}">${icon("close")}</button>
        </header>
        <div class="live-stage" data-live-stage>
          <p class="live-hint" data-live-hint>${esc(t("live_connecting"))}</p>
        </div>
        <div class="live-request" data-live-requests hidden></div>
        <div class="live-chat">
          <div class="live-chat-list" data-live-chat-list></div>
          <form class="live-chat-form" data-live-chat-form>
            <input type="text" maxlength="300" autocomplete="off" data-live-chat-input placeholder="${esc(tx("live_comment", "Escribe un comentario…"))}">
            <button type="submit" class="btn primary small">${esc(tx("live_send", "Enviar"))}</button>
          </form>
        </div>
        <div class="live-actions">
          <button type="button" class="call-btn" data-live-mic aria-pressed="true" title="${esc(t("call_mute"))}" ${isHost ? "" : "hidden"}>${icon("mic")}</button>
          <button type="button" class="call-btn" data-live-cam aria-pressed="true" title="${esc(t("call_camera"))}" ${isHost ? "" : "hidden"}>${icon("cam")}</button>
          ${isHost ? "" : `<button type="button" class="btn small" data-live-join>${esc(tx("live_ask_join", "Pedir unirme al live"))}</button>`}
          <button type="button" class="btn primary small" data-live-leave>${esc(t(isHost ? "live_end" : "live_leave"))}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const stage = overlay.querySelector("[data-live-stage]");
    const countEl = overlay.querySelector("[data-live-count]");
    const chatList = overlay.querySelector("[data-live-chat-list]");
    const requestsEl = overlay.querySelector("[data-live-requests]");
    const hideHint = () => { const h = stage.querySelector("[data-live-hint]"); if (h) h.remove(); };
    const tiles = () => [...stage.querySelectorAll(".live-tile")];

    function showSound() {
      if (isHost || state.soundOn || stage.querySelector("[data-live-sound]")) return;
      const b = node("button", "live-sound", `${icon("mic")}<span>${esc(t("live_tap_sound"))}</span>`);
      b.type = "button";
      b.setAttribute("data-live-sound", "1");
      b.onclick = () => {
        state.soundOn = true;
        stage.querySelectorAll(".live-tile:not(.self) video").forEach((v) => { v.muted = false; v.play().catch(() => {}); });
        b.remove();
      };
      stage.appendChild(b);
    }

    const setCount = () => {
      const n = [...state.peers.values()].filter((p) => p.pc.connectionState === "connected" || p.pc.connectionState === "connecting").length;
      if (!countEl) return;
      countEl.textContent = isHost
        ? (n ? t("live_viewers", { n }) : t("live_waiting"))
        : t("live_viewers", { n: n ? 1 : 0 });
    };

    function updateWatchers() {
      if (!isHost) return;
      const el = overlay.querySelector("[data-live-watchers]");
      if (!el) return;
      const names = [...state.peers.keys()].map((id) => peerName.get(id)).filter(Boolean);
      el.textContent = names.length ? t("live_watching", { names: names.join(", ") }) : "";
    }

    function localTile() {
      const tile = node("div", "live-tile self");
      tile.dataset.peer = me.id;
      tile.innerHTML = `<video autoplay playsinline muted></video><span class="call-name">${esc(t("call_you"))}</span>`;
      stage.appendChild(tile);
      return tile;
    }

    function labelFor(ownerId, streamId) {
      return streamNames.get(streamId) || peerName.get(ownerId) || hostName;
    }

    function attachStream(ownerId, stream) {
      let tile = tiles().find((c) => c.dataset.stream === stream.id);
      if (!tile) {
        tile = node("div", "live-tile");
        tile.dataset.stream = stream.id;
        tile.dataset.peer = ownerId;
        tile.innerHTML = `<video autoplay playsinline></video><span class="call-name"></span>`;
        stage.appendChild(tile);
        stream.onremovetrack = () => { if (!stream.getTracks().length) tile.remove(); };
      }
      tile.querySelector(".call-name").textContent = labelFor(ownerId, stream.id);
      const video = tile.querySelector("video");
      video.srcObject = stream;
      video.muted = isHost ? false : !state.soundOn;
      const play = () => video.play().catch(() => {});
      play();
      overlay.addEventListener("click", play, { once: true });
      hideHint();
      showSound();
    }

    function appendChat(name, text) {
      const p = node("p");
      const b = node("b");
      b.textContent = name || "…";
      p.appendChild(b);
      p.appendChild(document.createTextNode(text));
      chatList.appendChild(p);
      while (chatList.children.length > MAX_CHAT) chatList.firstChild.remove();
      chatList.scrollTop = chatList.scrollHeight;
    }

    async function openMedia() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error(t("call_media_error"));
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      state.local = stream;
      hideHint();
      const tile = localTile();
      tile.querySelector("video").srcObject = stream;
      return stream;
    }

    function addGuestTracks(entry) {
      if (!state.guest || entry.id === state.guest.id) return;
      const have = entry.pc.getSenders().map((s) => s.track);
      for (const track of state.guest.stream.getTracks()) {
        if (!have.includes(track)) entry.pc.addTrack(track, state.guest.stream);
      }
    }

    async function ensurePeer(id) {
      const known = state.peers.get(id);
      if (known) return known;
      const pc = new RTCPeerConnection({ iceServers: await iceReady });
      const entry = { pc, pending: [], id };
      state.peers.set(id, entry);
      const early = state.earlyIce.get(id);
      if (early) { entry.pending.push(...early); state.earlyIce.delete(id); }
      if (state.local) for (const track of state.local.getTracks()) pc.addTrack(track, state.local);
      if (isHost) addGuestTracks(entry);
      updateWatchers();
      pc.onicecandidate = (e) => {
        if (e.candidate) send("ice", { to: id, candidate: e.candidate.toJSON() });
      };
      pc.ontrack = (e) => {
        const stream = e.streams[0];
        if (!stream) return;
        if (isHost) {
          if (state.guest && state.guest.id !== id) return;
          state.guest = { id, stream };
          streamNames.set(stream.id, peerName.get(id) || "");
          attachStream(id, stream);
          clearTimeout(state.forwardTimer);
          state.forwardTimer = setTimeout(forwardGuest, 400);
          return;
        }
        attachStream(id, stream);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") { state.retry.delete(id); hideHint(); }
        if (["failed", "closed"].includes(pc.connectionState)) {
          state.peers.delete(id);
          stage.querySelectorAll(`[data-peer="${id}"]`).forEach((n) => n.remove());
          state.retry.delete(id);
        }
        updateWatchers();
        setCount();
      };
      return entry;
    }

    async function send(kind, payload) {
      if (state.closed) return null;
      try {
        return await api.sendLiveSignal(live.id, kind, payload || {});
      } catch (e) {
        console.error("No se pudo enviar la señal del live", e);
        return null;
      }
    }

    async function offerTo(id) {
      const entry = await ensurePeer(id);
      const restart = entry.pc.signalingState === "stable" && entry.pc.connectionState === "failed";
      const offer = await entry.pc.createOffer(restart ? { iceRestart: true } : undefined);
      await entry.pc.setLocalDescription(offer);
      await send("offer", { to: id, sdp: offer.sdp, type: offer.type });
      scheduleRetry(id);
    }

    async function forwardGuest() {
      if (!state.guest || state.closed) return;
      const name = peerName.get(state.guest.id) || "";
      send("guest", { name, stream: state.guest.stream.id });
      for (const [pid, entry] of [...state.peers.entries()]) {
        if (pid === state.guest.id) continue;
        addGuestTracks(entry);
        offerTo(pid).catch(() => {});
      }
    }

    function dropGuest() {
      if (!state.guest) return;
      const g = state.guest;
      state.guest = null;
      for (const [pid, entry] of [...state.peers.entries()]) {
        if (pid === g.id) continue;
        for (const sender of entry.pc.getSenders()) {
          if (sender.track && g.stream.getTracks().includes(sender.track)) { try { entry.pc.removeTrack(sender); } catch (e) { /* ya quitado */ } }
        }
        offerTo(pid).catch(() => {});
      }
      send("guest", { name: "", stream: "" });
    }

    function scheduleRetry(id) {
      const tries = state.retry.get(id) || 0;
      if (tries >= 4) return;
      state.retry.set(id, tries + 1);
      setTimeout(() => {
        if (state.closed) return;
        const entry = state.peers.get(id);
        if (!entry) return;
        if (entry.pc.connectionState === "connected") return;
        offerTo(id).catch(() => {});
      }, 5000);
    }

    function showRequest(id, name) {
      if (requestsEl.querySelector(`[data-req="${id}"]`)) return;
      const row = node("div");
      row.dataset.req = id;
      row.style.display = "contents";
      row.innerHTML = `<span>${esc(name)} ${esc(tx("live_wants_join", "quiere unirse al live"))}</span>
        <button type="button" class="btn primary small" data-yes>${esc(tx("live_accept", "Aceptar"))}</button>
        <button type="button" class="btn small" data-no>${esc(tx("live_decline", "Rechazar"))}</button>`;
      row.querySelector("[data-yes]").onclick = () => {
        if (state.guest) { toast(tx("live_has_guest", "Ya hay un invitado en el live"), "error"); return; }
        send("accept", { to: id });
        row.remove();
        requestsEl.hidden = !requestsEl.children.length;
      };
      row.querySelector("[data-no]").onclick = () => {
        send("decline", { to: id });
        row.remove();
        requestsEl.hidden = !requestsEl.children.length;
      };
      requestsEl.appendChild(row);
      requestsEl.hidden = false;
    }

    async function becomeGuest() {
      if (state.isGuest) return;
      try {
        await openMedia();
      } catch (e) {
        toast(t("call_media_error"), "error");
        return;
      }
      state.isGuest = true;
      overlay.querySelector("[data-live-mic]").hidden = false;
      overlay.querySelector("[data-live-cam]").hidden = false;
      const joinBtn = overlay.querySelector("[data-live-join]");
      if (joinBtn) joinBtn.hidden = true;
      const entry = await ensurePeer(live.host_id);
      const have = entry.pc.getSenders().map((s) => s.track);
      for (const track of state.local.getTracks()) if (!have.includes(track)) entry.pc.addTrack(track, state.local);
      await offerTo(live.host_id);
      toast(tx("live_you_are_in", "Ya estás en el live"));
    }

    async function handleSignal(sig) {
      if (!sig || state.closed) return;
      const key = String(sig.id);
      if (state.seen.has(key)) return;
      state.seen.add(key);
      if (sig.sender_id === me.id) return;
      state.lastSeen.set(sig.sender_id, Date.now());
      const payload = sig.payload || {};
      const fromId = sig.sender_id;
      if (payload.name) peerName.set(fromId, payload.name);

      if (sig.kind === "chat") {
        const text = String(payload.text || "").slice(0, 300);
        if (text) appendChat(payload.name, text);
        return;
      }
      if (sig.kind === "here") { updateWatchers(); return; }
      if (sig.kind === "join") {
        if (isHost) await offerTo(fromId);
        setCount();
        return;
      }
      if (sig.kind === "request") {
        const age = Date.now() - new Date(sig.created_at || Date.now()).getTime();
        if (isHost && age < 120000) showRequest(fromId, payload.name || "…");
        return;
      }
      if (sig.kind === "accept") {
        if (fromId === live.host_id && payload.to === me.id) await becomeGuest();
        return;
      }
      if (sig.kind === "decline") {
        if (fromId === live.host_id && payload.to === me.id) {
          state.requested = false;
          const b = overlay.querySelector("[data-live-join]");
          if (b) b.disabled = false;
          toast(tx("live_declined", "El anfitrión no aceptó la solicitud"), "error");
        }
        return;
      }
      if (sig.kind === "guest") {
        if (fromId !== live.host_id || isHost) return;
        if (payload.stream) {
          streamNames.set(payload.stream, payload.name || "");
          const tile = tiles().find((c) => c.dataset.stream === payload.stream);
          if (tile) tile.querySelector(".call-name").textContent = payload.name || hostName;
        }
        return;
      }
      if (sig.kind === "offer") {
        if (payload.to && payload.to !== me.id) return;
        const entry = await ensurePeer(fromId);
        await entry.pc.setRemoteDescription({ type: "offer", sdp: payload.sdp });
        for (const c of entry.pending.splice(0)) await entry.pc.addIceCandidate(c).catch(() => {});
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        await send("answer", { to: fromId, sdp: answer.sdp, type: answer.type });
        setCount();
        return;
      }
      if (sig.kind === "answer") {
        if (payload.to && payload.to !== me.id) return;
        const entry = state.peers.get(fromId);
        if (entry) {
          await entry.pc.setRemoteDescription({ type: "answer", sdp: payload.sdp });
          for (const c of entry.pending.splice(0)) await entry.pc.addIceCandidate(c).catch(() => {});
        }
        setCount();
        return;
      }
      if (sig.kind === "ice") {
        if (payload.to && payload.to !== me.id) return;
        const entry = state.peers.get(fromId);
        if (!entry) {
          const list = state.earlyIce.get(fromId) || [];
          list.push(payload.candidate);
          state.earlyIce.set(fromId, list);
          return;
        }
        if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
          await entry.pc.addIceCandidate(payload.candidate).catch(() => {});
        } else {
          entry.pending.push(payload.candidate);
        }
        return;
      }
      if (sig.kind === "leave") {
        const entry = state.peers.get(fromId);
        if (entry) { try { entry.pc.close(); } catch (e) { /* ya cerrada */ } state.peers.delete(fromId); }
        stage.querySelectorAll(`[data-peer="${fromId}"]`).forEach((n) => n.remove());
        const req = requestsEl.querySelector(`[data-req="${fromId}"]`);
        if (req) req.remove();
        requestsEl.hidden = !requestsEl.children.length;
        if (isHost && state.guest && state.guest.id === fromId) dropGuest();
        updateWatchers();
        setCount();
        return;
      }
      if (sig.kind === "end") {
        if (fromId === live.host_id) close(t("live_ended"));
      }
    }

    async function close(message) {
      if (state.closed) return;
      state.closed = true;
      window.__nexaLive = null;
      if (state.unsub) { try { state.unsub(); } catch (e) { /* canal ya cerrado */ } }
      if (state.poll) clearInterval(state.poll);
      if (state.joinTimer) { clearInterval(state.joinTimer); state.joinTimer = null; }
      if (state.beat) { clearInterval(state.beat); state.beat = null; }
      if (state.sweep) { clearInterval(state.sweep); state.sweep = null; }
      clearTimeout(state.forwardTimer);
      for (const entry of state.peers.values()) { try { entry.pc.close(); } catch (e) { /* ya cerrada */ } }
      state.peers.clear();
      if (state.local) for (const track of state.local.getTracks()) track.stop();
      overlay.remove();
      if (message) toast(message);
      if (onEnd) onEnd();
    }

    const leave = async () => {
      if (state.closed) return;
      await send("leave", { name: me.username });
      if (isHost) {
        try { await api.endLive(live.id); } catch (e) { /* se cierra igual */ }
        await send("end", {});
      }
      close(t(isHost ? "live_ended" : "live_left"));
    };
    overlay.querySelector("[data-live-close]").onclick = leave;
    overlay.querySelector("[data-live-leave]").onclick = leave;

    overlay.querySelector("[data-live-invite]").onclick = async () => {
      const url = window.location.origin + window.location.pathname;
      const text = `${hostName} está en vivo en NEXA: ${live.title || ""}. Entra aquí: `;
      try {
        if (navigator.share) { await navigator.share({ title: "NEXA", text, url }); return; }
      } catch (e) { if (e && e.name === "AbortError") return; }
      try {
        await navigator.clipboard.writeText(text + url);
        toast(tx("live_link_copied", "Enlace copiado. Pégalo donde quieras invitar."));
      } catch (e) { toast(text + url); }
    };

    const joinBtn = overlay.querySelector("[data-live-join]");
    if (joinBtn) joinBtn.onclick = async () => {
      if (state.requested) return;
      state.requested = true;
      joinBtn.disabled = true;
      await send("request", { name: me.username });
      toast(tx("live_request_sent", "Solicitud enviada al anfitrión"));
    };

    overlay.querySelector("[data-live-chat-form]").onsubmit = async (ev) => {
      ev.preventDefault();
      const input = overlay.querySelector("[data-live-chat-input]");
      const text = input.value.trim().slice(0, 300);
      if (!text) return;
      input.value = "";
      appendChat(me.username, text);
      await send("chat", { name: me.username, text });
    };

    const micBtn = overlay.querySelector("[data-live-mic]");
    micBtn.onclick = () => {
      state.audio = !state.audio;
      for (const track of (state.local ? state.local.getAudioTracks() : [])) track.enabled = state.audio;
      micBtn.setAttribute("aria-pressed", state.audio ? "true" : "false");
      micBtn.innerHTML = icon(state.audio ? "mic" : "mic_off");
    };
    const camBtn = overlay.querySelector("[data-live-cam]");
    camBtn.onclick = () => {
      state.video = !state.video;
      for (const track of (state.local ? state.local.getVideoTracks() : [])) track.enabled = state.video;
      camBtn.setAttribute("aria-pressed", state.video ? "true" : "false");
      camBtn.innerHTML = icon(state.video ? "cam" : "cam_off");
    };

    (async () => {
      if (isHost) {
        try {
          await openMedia();
        } catch (e) {
          toast(t("call_media_error"), "error");
          close();
          return;
        }
      }
      try {
        state.unsub = api.subscribeLiveSignals(live.id, (sig) => { handleSignal(sig); });
      } catch (e) {
        state.unsub = null;
      }
      try {
        const past = await api.liveSignals(live.id);
        for (const sig of past) await handleSignal(sig);
      } catch (e) { /* si falla, el tiempo real sigue funcionando */ }
      if (isHost) {
        state.sweep = setInterval(() => {
          if (state.closed) return;
          const now = Date.now();
          let changed = false;
          for (const [id, entry] of [...state.peers.entries()]) {
            if (entry.pc.connectionState === "connected") {
              state.lastSeen.set(id, now);
              continue;
            }
            const seen = state.lastSeen.get(id) || 0;
            if (now - seen <= PRESENCE_TTL) continue;
            try { entry.pc.close(); } catch (e) { /* ya cerrada */ }
            state.peers.delete(id);
            state.retry.delete(id);
            state.lastSeen.delete(id);
            stage.querySelectorAll(`[data-peer="${id}"]`).forEach((n) => n.remove());
            if (state.guest && state.guest.id === id) dropGuest();
            changed = true;
          }
          if (changed) { updateWatchers(); setCount(); }
        }, PRESENCE_SWEEP);
      }
      state.poll = setInterval(async () => {
        try {
          const rows = await api.liveSignals(live.id);
          for (const sig of rows) await handleSignal(sig);
        } catch (e) { /* se reintenta en el siguiente ciclo */ }
      }, 6000);
      await send("join", { name: me.username });
      let joinTries = 0;
      state.joinTimer = setInterval(() => {
        if (state.closed || state.peers.size || joinTries >= 6) {
          clearInterval(state.joinTimer); state.joinTimer = null; return;
        }
        joinTries += 1;
        send("join", { name: me.username });
      }, 3000);
      state.beat = setInterval(() => { if (!state.closed) send("here", { name: me.username }); }, 20000);
      setCount();
    })();

    const controller = { close, state };
    window.__nexaLive = controller;
    return controller;
  }

  window.NexaLive = { start };
})();
