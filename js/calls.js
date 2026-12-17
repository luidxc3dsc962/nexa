/*
 * NEXA — llamadas de grupo.
 *
 * WebRTC de malla con señalización por Supabase Realtime: cada señal es una
 * fila de group_call_signals, una tabla que solo pueden leer y escribir los
 * miembros del grupo. La cámara y el micrófono solo se encienden cuando la
 * persona pulsa el botón de llamar; no se graba nada.
 */
(() => {
  "use strict";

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

  function start(ctx) {
    if (window.__nexaCall) return window.__nexaCall;
    const { api, me, group, t, toast, onEnd } = ctx;

    const state = {
      call: null,
      local: null,
      peers: new Map(),
      seen: new Set(),
      unsub: null,
      closed: false,
      audio: true,
      video: true,
    };
    const peerName = new Map();

    // Los servidores ICE se resuelven una vez por llamada: config.js manda y,
    // si no hay TURN fijo, se piden credenciales temporales a la función
    // turn-credentials (Cloudflare TURN). Si falla, la llamada sigue con STUN.
    const iceReady = (async () => {
      const cfg = window.NEXA_CONFIG || {};
      if (Array.isArray(cfg.ICE_SERVERS) && cfg.ICE_SERVERS.length) return cfg.ICE_SERVERS;
      if (typeof api.iceServers === "function") {
        try {
          const list = await api.iceServers();
          return (Array.isArray(list) && list.length) ? list : FALLBACK_ICE;
        } catch (e) {
          return FALLBACK_ICE;
        }
      }
      return FALLBACK_ICE;
    })();

    const overlay = node("div", "call-overlay");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.innerHTML = `
      <div class="call-box">
        <header class="call-head">
          <span class="call-dot"></span>
          <div class="call-title"><strong>${esc2(t("call_title"))}</strong><span class="muted small">${esc2(group.title)}</span></div>
          <span class="call-status" data-call-status>${esc2(t("call_connecting"))}</span>
        </header>
        <div class="call-grid" data-call-grid></div>
        <p class="call-hint muted small" data-call-hint>${esc2(t("call_hint"))}</p>
        <div class="call-actions">
          <button type="button" class="call-btn" data-call-mic aria-pressed="true" title="${esc2(t("call_mute"))}">${icon2("mic")}</button>
          <button type="button" class="call-btn" data-call-cam aria-pressed="true" title="${esc2(t("call_camera"))}">${icon2("cam")}</button>
          <button type="button" class="call-btn danger" data-call-hangup title="${esc2(t("call_hangup"))}">${icon2("phone_off")}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const grid = overlay.querySelector("[data-call-grid]");
    const statusEl = overlay.querySelector("[data-call-status]");
    const hintEl = overlay.querySelector("[data-call-hint]");

    function esc2(v) {
      return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
    function icon2(name) {
      const paths = {
        mic: '<circle cx="12" cy="8" r="3.4"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
        mic_off: '<path d="M4 4l16 16"/><path d="M9 9v-.5a3 3 0 0 1 5.6-1.5M15 12.5V15a3 3 0 0 1-5.2 2.1"/><path d="M5.5 11a6.5 6.5 0 0 0 9.4 5.8M18.5 11a6.5 6.5 0 0 1-.6 2.7"/>',
        cam: '<rect x="3" y="6" width="12" height="12" rx="3"/><path d="m15 11 6-3.5v9L15 13z"/>',
        cam_off: '<path d="M4 4l16 16"/><path d="M3 9v6a3 3 0 0 0 3 3h6a3 3 0 0 0 2.5-1.3"/><path d="M15 12.6V9a3 3 0 0 0-3-3H8M21 8.5 15 12v3l6 3.5z"/>',
        phone_off: '<path d="M4 4l16 16"/><path d="M3.5 8.5c4.7-4 12.3-4 17 0l-2.20 2.2a2 2 0 0 1-2.4.3l-1.9-1a2 2 0 0 0-2.3.4L9.5 13"/>',
      };
      return `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || ""}</svg>`;
    }

    const setStatus = () => {
      const active = [...state.peers.values()].filter((p) => p.pc.connectionState === "connected" || p.pc.connectionState === "connecting");
      const n = active.length;
      statusEl.textContent = n
        ? t("call_people", { n: n + 1 })
        : t("call_waiting");
      hintEl.hidden = n > 0;
    };

    const localTile = node("div", "call-tile self");
    localTile.innerHTML = `<video autoplay playsinline muted></video><span class="call-name">${esc2(t("call_you"))}</span>`;
    grid.appendChild(localTile);

    function addTile(id, name) {
      if ([...grid.children].some((c) => c.dataset.peer === id)) return;
      const tile = node("div", "call-tile");
      tile.dataset.peer = id;
      tile.innerHTML = `<video autoplay playsinline></video><span class="call-name">${esc2(name || t("someone"))}</span>`;
      grid.appendChild(tile);
    }

    let mediaError = false;
    async function openMedia() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        mediaError = true;
        throw new Error(t("call_media_error"));
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      state.local = stream;
      localTile.querySelector("video").srcObject = stream;
      return stream;
    }

    async function ensurePeer(id) {
      const known = state.peers.get(id);
      if (known) return known;
      const pc = new RTCPeerConnection({ iceServers: await iceReady });
      const entry = { pc, pending: [], id };
      state.peers.set(id, entry);
      addTile(id, peerName.get(id));
      if (state.local) for (const track of state.local.getTracks()) pc.addTrack(track, state.local);
      pc.onicecandidate = (e) => {
        if (e.candidate) send("ice", { to: id, candidate: e.candidate.toJSON() });
      };
      pc.ontrack = (e) => {
        const tile = grid.querySelector(`[data-peer="${id}"] video`);
        if (tile) tile.srcObject = e.streams[0];
      };
      pc.onconnectionstatechange = () => {
        setStatus();
        if (pc.connectionState === "failed") {
          try { pc.restartIce(); } catch (err) { /* se reintenta en la próxima señal */ }
        }
      };
      return entry;
    }

    async function send(kind, payload) {
      if (!state.call || state.closed) return null;
      try {
        return await api.sendCallSignal(state.call.id, group.id, kind, payload || {});
      } catch (e) {
        console.error("No se pudo enviar la señal de llamada", e);
        return null;
      }
    }

    async function offerTo(id) {
      const entry = await ensurePeer(id);
      const offer = await entry.pc.createOffer();
      await entry.pc.setLocalDescription(offer);
      await send("offer", { to: id, sdp: offer.sdp, type: offer.type });
    }

    async function handleSignal(sig) {
      if (!sig || state.closed) return;
      const key = String(sig.id);
      if (state.seen.has(key)) return;
      state.seen.add(key);
      if (sig.sender_id === me.id) return;
      const payload = sig.payload || {};
      const fromId = sig.sender_id;
      if (payload.name) peerName.set(fromId, payload.name);

      if (sig.kind === "join") {
        addTile(fromId, payload.name);
        // Regla fija para no cruzar ofertas: propone quien tiene el id menor.
        if (String(me.id) < String(fromId)) await offerTo(fromId);
        setStatus();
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
        setStatus();
        return;
      }
      if (sig.kind === "answer") {
        const entry = state.peers.get(fromId);
        if (entry) await entry.pc.setRemoteDescription({ type: "answer", sdp: payload.sdp });
        return;
      }
      if (sig.kind === "ice") {
        if (payload.to && payload.to !== me.id) return;
        const entry = state.peers.get(fromId);
        if (entry && entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
          await entry.pc.addIceCandidate(payload.candidate).catch(() => {});
        } else if (entry) {
          entry.pending.push(payload.candidate);
        }
        return;
      }
      if (sig.kind === "leave") {
        const entry = state.peers.get(fromId);
        if (entry) { try { entry.pc.close(); } catch (e) { /* ya cerrada */ } state.peers.delete(fromId); }
        grid.querySelector(`[data-peer="${fromId}"]`)?.remove();
        setStatus();
        return;
      }
      if (sig.kind === "end") {
        close(t("call_ended"));
      }
    }

    async function close(message) {
      if (state.closed) return;
      state.closed = true;
      window.__nexaCall = null;
      if (state.unsub) { try { state.unsub(); } catch (e) { /* canal ya cerrado */ } }
      for (const entry of state.peers.values()) { try { entry.pc.close(); } catch (e) { /* ya cerrada */ } }
      state.peers.clear();
      if (state.local) for (const track of state.local.getTracks()) track.stop();
      overlay.remove();
      if (message) toast(message);
      if (onEnd) onEnd();
    }

    overlay.querySelector("[data-call-hangup]").onclick = async () => {
      const wasStarter = state.call && state.call.started_by === me.id;
      await send("leave", { name: me.username });
      if (wasStarter) {
        try { await api.endGroupCall(state.call.id); } catch (e) { /* queda sin cerrar */ }
        await send("end", {});
      }
      close(t("call_left"));
    };
    const micBtn = overlay.querySelector("[data-call-mic]");
    micBtn.onclick = () => {
      state.audio = !state.audio;
      for (const track of (state.local ? state.local.getAudioTracks() : [])) track.enabled = state.audio;
      micBtn.setAttribute("aria-pressed", state.audio ? "true" : "false");
      micBtn.innerHTML = icon2(state.audio ? "mic" : "mic_off");
      micBtn.title = t(state.audio ? "call_mute" : "call_unmute");
    };
    const camBtn = overlay.querySelector("[data-call-cam]");
    camBtn.onclick = () => {
      state.video = !state.video;
      for (const track of (state.local ? state.local.getVideoTracks() : [])) track.enabled = state.video;
      camBtn.setAttribute("aria-pressed", state.video ? "true" : "false");
      camBtn.innerHTML = icon2(state.video ? "cam" : "cam_off");
      camBtn.title = t(state.video ? "call_camera_off" : "call_camera");
      localTile.classList.toggle("cam-off", !state.video);
    };

    (async () => {
      try {
        await openMedia();
      } catch (e) {
        console.warn(e);
        statusEl.textContent = t("call_media_error");
        hintEl.textContent = t("call_media_hint");
        overlay.querySelector(".call-actions").querySelectorAll("[data-call-mic],[data-call-cam]").forEach((b) => { b.disabled = true; });
        return;
      }
      try {
        state.call = await api.activeGroupCall(group.id);
        if (!state.call) state.call = await api.startGroupCall(group.id);
      } catch (e) {
        statusEl.textContent = e.message;
        return;
      }
      state.unsub = api.subscribeCallSignals(group.id, (sig) => {
        if (state.call && sig.call_id === state.call.id) handleSignal(sig);
      });
      try {
        const past = await api.callSignals(state.call.id);
        for (const sig of past) await handleSignal(sig);
      } catch (e) { /* si falla, el tiempo real sigue funcionando */ }
      await send("join", { name: me.username });
      setStatus();
    })();

    const controller = { close, state };
    window.__nexaCall = controller;
    return controller;
  }

  window.NexaCall = { start };
})();
