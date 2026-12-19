/*
 * NEXA — lives públicos.
 *
 * WebRTC con señalización por Supabase Realtime: cada señal es una fila de
 * live_signals. Cualquier persona con sesión puede entrar a un live, aunque no
 * sea amiga ni siga a quien transmite; las políticas de la base solo piden que
 * el live exista y esté activo.
 *
 * Quien transmite publica cámara y micrófono. Quien entra solo recibe: no se
 * le pide cámara ni micrófono y no se graba nada.
 */
(() => {
  "use strict";

  // Si alguien cierra la pestaña sin avisar, deja de mandar su latido y se
  // quita de la lista de espectadores pasado este tiempo.
  const PRESENCE_TTL = 45000;
  const PRESENCE_SWEEP = 10000;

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

  function start(ctx) {
    if (window.__nexaLive) window.__nexaLive.close();
    const { api, me, live, t, toast, onEnd } = ctx;
    const isHost = live.host_id === me.id;
    const hostName = (live.host && live.host.username) || t("someone");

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
    };
    const peerName = new Map();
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
          <button type="button" class="icon-btn" data-live-close aria-label="${esc(t("close"))}">${icon("close")}</button>
        </header>
        <div class="live-stage" data-live-stage>
          <p class="live-hint" data-live-hint>${esc(t("live_connecting"))}</p>
        </div>
        <div class="live-actions">
          ${isHost ? `
            <button type="button" class="call-btn" data-live-mic aria-pressed="true" title="${esc(t("call_mute"))}">${icon("mic")}</button>
            <button type="button" class="call-btn" data-live-cam aria-pressed="true" title="${esc(t("call_camera"))}">${icon("cam")}</button>` : ""}
          <button type="button" class="btn primary small" data-live-leave>${esc(t(isHost ? "live_end" : "live_leave"))}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const stage = overlay.querySelector("[data-live-stage]");
    const countEl = overlay.querySelector("[data-live-count]");
    const hideHint = () => { const h = stage.querySelector("[data-live-hint]"); if (h) h.remove(); };

    // El navegador solo deja reproducir video con audio después de un toque.
    // El video remoto empieza silenciado para que la imagen se vea siempre y
    // se ofrece un botón para activar el sonido.
    function showSound() {
      if (isHost || stage.querySelector("[data-live-sound]")) return;
      const b = node("button", "live-sound", `${icon("mic")}<span>${esc(t("live_tap_sound"))}</span>`);
      b.type = "button";
      b.setAttribute("data-live-sound", "1");
      b.onclick = () => {
        const v = stage.querySelector("[data-peer] video");
        if (v) { v.muted = false; v.play().catch(() => {}); }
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

    // Quien transmite ve en todo momento los nombres de quienes están mirando.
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

    function addTile(id, name) {
      if (isHost) return;
      if ([...stage.children].some((c) => c.dataset.peer === id)) return;
      const tile = node("div", "live-tile");
      tile.dataset.peer = id;
      tile.innerHTML = `<video autoplay playsinline></video><span class="call-name">${esc(name || hostName)}</span>`;
      stage.appendChild(tile);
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

    async function ensurePeer(id) {
      const known = state.peers.get(id);
      if (known) return known;
      const pc = new RTCPeerConnection({ iceServers: await iceReady });
      const entry = { pc, pending: [], id };
      state.peers.set(id, entry);
      // Los candidatos pueden llegar antes que la oferta; se guardan hasta que
      // el peer existe para no perder la conexión.
      const early = state.earlyIce.get(id);
      if (early) { entry.pending.push(...early); state.earlyIce.delete(id); }
      addTile(id, peerName.get(id));
      if (state.local) for (const track of state.local.getTracks()) pc.addTrack(track, state.local);
      updateWatchers();
      pc.onicecandidate = (e) => {
        if (e.candidate) send("ice", { to: id, candidate: e.candidate.toJSON() });
      };
      pc.ontrack = (e) => {
        const video = stage.querySelector(`[data-peer="${id}"] video`);
        if (!video) return;
        video.srcObject = e.streams[0];
        // Algunos navegadores bloquean el audio automático: el primer toque
        // sobre la pantalla vuelve a intentar la reproducción.
        video.muted = true;
        const play = () => video.play().catch(() => {});
        play();
        overlay.addEventListener("click", play, { once: true });
        hideHint();
        showSound();
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") { state.retry.delete(id); hideHint(); }
        if (["failed", "closed"].includes(pc.connectionState)) {
          state.peers.delete(id);
          stage.querySelector(`[data-peer="${id}"]`)?.remove();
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
      // Si ya hubo una oferta sin respuesta, se refresca con reinicio de ICE.
      const restart = entry.pc.signalingState === "stable" && entry.pc.connectionState === "failed";
      const offer = await entry.pc.createOffer(restart ? { iceRestart: true } : undefined);
      await entry.pc.setLocalDescription(offer);
      await send("offer", { to: id, sdp: offer.sdp, type: offer.type });
      scheduleRetry(id);
    }

    // Si la respuesta o los candidatos se pierden, se vuelve a ofrecer unas
    // cuantas veces antes de darse por vencido.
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

      if (sig.kind === "here") {
        updateWatchers();
        return;
      }
      if (sig.kind === "join") {
        // Quien transmite ofrece a cada persona que entra; así quien mira no
        // necesita publicar cámara para recibir la señal.
        if (isHost) await offerTo(fromId);
        setCount();
        return;
      }
      if (sig.kind === "offer") {
        if (payload.to && payload.to !== me.id) return;
        const entry = await ensurePeer(fromId);
        addTile(fromId, payload.name);
        await entry.pc.setRemoteDescription({ type: "offer", sdp: payload.sdp });
        for (const c of entry.pending.splice(0)) await entry.pc.addIceCandidate(c).catch(() => {});
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        await send("answer", { to: fromId, sdp: answer.sdp, type: answer.type });
        setCount();
        return;
      }
      if (sig.kind === "answer") {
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
        stage.querySelector(`[data-peer="${fromId}"]`)?.remove();
        updateWatchers();
        setCount();
        return;
      }
      if (sig.kind === "end") {
        close(t("live_ended"));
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

    const micBtn = overlay.querySelector("[data-live-mic]");
    if (micBtn) micBtn.onclick = () => {
      state.audio = !state.audio;
      for (const track of (state.local ? state.local.getAudioTracks() : [])) track.enabled = state.audio;
      micBtn.setAttribute("aria-pressed", state.audio ? "true" : "false");
      micBtn.innerHTML = icon(state.audio ? "mic" : "mic_off");
    };
    const camBtn = overlay.querySelector("[data-live-cam]");
    if (camBtn) camBtn.onclick = () => {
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
        // Si el tiempo real no arranca, el sondeo sigue trayendo las señales.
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
            // Una conexión viva sigue en la lista sin necesidad de latidos.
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
            stage.querySelector(`[data-peer="${id}"]`)?.remove();
            changed = true;
          }
          if (changed) { updateWatchers(); setCount(); }
        }, PRESENCE_SWEEP);
      }
      // Respaldo por si el tiempo real no entrega alguna señal.
      state.poll = setInterval(async () => {
        try {
          const rows = await api.liveSignals(live.id);
          for (const sig of rows) await handleSignal(sig);
        } catch (e) { /* se reintenta en el siguiente ciclo */ }
      }, 6000);
      await send("join", { name: me.username });
      // Si la señal de entrada se pierde, se repite hasta que llegue la oferta.
      let joinTries = 0;
      state.joinTimer = setInterval(() => {
        if (state.closed || state.peers.size || joinTries >= 6) {
          clearInterval(state.joinTimer); state.joinTimer = null; return;
        }
        joinTries += 1;
        send("join", { name: me.username });
      }, 3000);
      // Aviso periódico de que sigue mirando, para que la lista no se quede
      // con nombres de gente que ya se fue.
      state.beat = setInterval(() => { if (!state.closed) send("here", { name: me.username }); }, 20000);
      setCount();
    })();

    const controller = { close, state };
    window.__nexaLive = controller;
    return controller;
  }

  window.NexaLive = { start };
})();
