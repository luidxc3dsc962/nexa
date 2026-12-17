/*
 * NEXA — llamadas directas uno a uno.
 *
 * WebRTC entre dos personas con señalización por Supabase Realtime:
 * direct_calls guarda la llamada y direct_call_signals las señales, y solo las
 * dos personas implicadas pueden leerlas o escribirlas. La cámara y el
 * micrófono se encienden únicamente cuando alguien inicia o acepta la llamada;
 * no se graba nada y al colgar se apagan las pistas.
 */
(() => {
  "use strict";

  const FALLBACK_ICE = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ];

  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const ICONS = {
    mic: '<circle cx="12" cy="8" r="3.4"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
    mic_off: '<path d="M4 4l16 16"/><path d="M9 9v-.5a3 3 0 0 1 5.6-1.5M15 12.5V15a3 3 0 0 1-5.2 2.1"/><path d="M5.5 11a6.5 6.5 0 0 0 9.4 5.8M18.5 11a6.5 6.5 0 0 1-.6 2.7"/>',
    cam: '<rect x="3" y="6" width="12" height="12" rx="3"/><path d="m15 11 6-3.5v9L15 13z"/>',
    cam_off: '<path d="M4 4l16 16"/><path d="M3 9v6a3 3 0 0 0 3 3h6a3 3 0 0 0 2.5-1.3"/><path d="M15 12.6V9a3 3 0 0 0-3-3H8M21 8.5 15 12v3l6 3.5z"/>',
    phone_off: '<path d="M4 4l16 16"/><path d="M3.5 8.5c4.7-4 12.3-4 17 0l-2.20 2.2a2 2 0 0 1-2.4.3l-1.9-1a2 2 0 0 0-2.3.4L9.5 13"/>',
  };
  const icon = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;

  function overlayFor(ctx, peer) {
    const { t } = ctx;
    const el = document.createElement("div");
    el.className = "call-overlay";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.innerHTML = `
      <div class="call-box">
        <header class="call-head">
          <span class="call-dot"></span>
          <div class="call-title"><strong>${esc(t("call_direct"))}</strong><span class="muted small">${esc(peer.username)}</span></div>
          <span class="call-status" data-call-status>${esc(t("call_connecting"))}</span>
        </header>
        <div class="call-grid" data-call-grid>
          <div class="call-tile self"><video autoplay playsinline muted></video><span class="call-name">${esc(t("call_you"))}</span></div>
          <div class="call-tile" data-peer="${esc(peer.id)}"><video autoplay playsinline></video><span class="call-name">${esc(peer.username)}</span></div>
        </div>
        <p class="call-hint muted small" data-call-hint>${esc(t("call_direct_hint"))}</p>
        <div class="call-actions">
          <button type="button" class="call-btn" data-call-mic aria-pressed="true" title="${esc(t("call_mute"))}">${icon("mic")}</button>
          <button type="button" class="call-btn" data-call-cam aria-pressed="true" title="${esc(t("call_camera"))}">${icon("cam")}</button>
          <button type="button" class="call-btn danger" data-call-hangup title="${esc(t("call_hangup"))}">${icon("phone_off")}</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    return el;
  }

  function start(ctx, { call = null, incoming = false } = {}) {
    if (window.__nexaDirect) return window.__nexaDirect;
    const { api, me, peer, t, toast, onEnd } = ctx;
    const el = overlayFor(ctx, peer);
    const grid = el.querySelector("[data-call-grid]");
    const statusEl = el.querySelector("[data-call-status]");
    const hintEl = el.querySelector("[data-call-hint]");
    const selfVideo = el.querySelector(".call-tile.self video");
    const remoteVideo = el.querySelector(`[data-peer="${peer.id}"] video`);

    const st = {
      call, pc: null, local: null, pending: [], unsub: null, closed: false,
      audio: true, video: true, remoteDesc: false, timer: null, answered: false,
      seen: new Set(), poll: null, netTimer: null, netWarned: false, candidates: 0,
    };

    // Servidores ICE una vez por llamada: config.js manda; si no hay TURN fijo,
    // se piden credenciales temporales a turn-credentials (Cloudflare TURN).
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

    const setStatus = (text) => { if (text) statusEl.textContent = text; };

    // Si la negociación termina pero los medios no llegan, se avisa en vez de
    // dejar la llamada en «preparando» para siempre.
    function watchNetwork() {
      if (st.netTimer || st.closed) return;
      st.netTimer = setTimeout(() => {
        st.netTimer = null;
        const pc = st.pc;
        if (st.closed || !pc || pc.connectionState === "connected") return;
        st.netWarned = true;
        setStatus(t("call_net_error"));
        hintEl.textContent = t("call_net_hint");
      }, 18000);
    }

    async function ensurePc() {
      if (st.pc) return st.pc;
      const pc = new RTCPeerConnection({ iceServers: await iceReady });
      st.pc = pc;
      if (st.local) for (const track of st.local.getTracks()) pc.addTrack(track, st.local);
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          st.candidates++;
          send("ice", { candidate: e.candidate.toJSON() });
        } else if (!st.candidates && !st.netWarned && !st.closed) {
          // Sin un solo candidato no hay ruta posible: se dice en vez de
          // esperar 18 segundos a que falle la conexión.
          st.netWarned = true;
          setStatus(t("call_net_error"));
          hintEl.textContent = t("call_no_candidates");
        }
      };
      pc.ontrack = (e) => {
        if (remoteVideo) remoteVideo.srcObject = e.streams[0];
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") {
          if (st.netTimer) { clearTimeout(st.netTimer); st.netTimer = null; }
          st.netWarned = false;
          setStatus(t("call_connected"));
        } else if (pc.connectionState === "failed") { try { pc.restartIce(); } catch (err) { /* se reintenta con la próxima señal */ } }
      };
      return pc;
    }

    async function send(kind, payload) {
      if (!st.call || st.closed) return null;
      try {
        return await api.sendDirectCallSignal(st.call.id, kind, payload || {});
      } catch (e) {
        console.error("No se pudo enviar la señal de llamada directa", e);
        return null;
      }
    }

    async function openMedia() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error(t("call_media_error"));
      st.local = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      if (selfVideo) selfVideo.srcObject = st.local;
    }

    async function offer() {
      const pc = await ensurePc();
      const o = await pc.createOffer();
      await pc.setLocalDescription(o);
      await send("offer", { sdp: o.sdp, type: o.type, name: me.username });
    }

    async function onSignal(sig) {
      if (!sig || st.closed || sig.sender_id === me.id) return;
      if (sig.id) {
        if (st.seen.has(sig.id)) return;
        st.seen.add(sig.id);
      }
      const p = sig.payload || {};
      if (sig.kind === "accept") {
        st.answered = true;
        if (st.timer) { clearTimeout(st.timer); st.timer = null; }
        setStatus(t("call_connecting"));
        await offer();
        return;
      }
      if (sig.kind === "offer") {
        const pc = await ensurePc();
        await pc.setRemoteDescription({ type: "offer", sdp: p.sdp });
        st.remoteDesc = true;
        for (const c of st.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        const a = await pc.createAnswer();
        await pc.setLocalDescription(a);
        await send("answer", { sdp: a.sdp, type: a.type });
        watchNetwork();
        return;
      }
      if (sig.kind === "answer") {
        const pc = await ensurePc();
        if (!st.remoteDesc) {
          await pc.setRemoteDescription({ type: "answer", sdp: p.sdp });
          st.remoteDesc = true;
          for (const c of st.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
          watchNetwork();
        }
        return;
      }
      if (sig.kind === "ice") {
        const pc = st.pc;
        if (pc && st.remoteDesc) await pc.addIceCandidate(p.candidate).catch(() => {});
        else if (p.candidate) st.pending.push(p.candidate);
        return;
      }
      if (sig.kind === "decline") {
        close(t("call_declined"));
        return;
      }
      if (sig.kind === "leave" || sig.kind === "end") {
        close(t("call_ended"));
      }
    }

    async function close(message) {
      if (st.closed) return;
      st.closed = true;
      window.__nexaDirect = null;
      if (st.timer) clearTimeout(st.timer);
      if (st.poll) { clearInterval(st.poll); st.poll = null; }
      if (st.netTimer) { clearTimeout(st.netTimer); st.netTimer = null; }
      if (st.unsub) { try { st.unsub(); } catch (e) { /* canal ya cerrado */ } }
      if (st.pc) { try { st.pc.close(); } catch (e) { /* ya cerrada */ } }
      if (st.local) for (const track of st.local.getTracks()) track.stop();
      el.remove();
      if (message) toast(message);
      if (onEnd) onEnd();
    }

    el.querySelector("[data-call-hangup]").onclick = async () => {
      await send("leave", {});
      if (st.call) { try { await api.endDirectCall(st.call.id); } catch (e) { /* queda sin cerrar */ } }
      close(t("call_left"));
    };
    const micBtn = el.querySelector("[data-call-mic]");
    micBtn.onclick = () => {
      st.audio = !st.audio;
      for (const track of (st.local ? st.local.getAudioTracks() : [])) track.enabled = st.audio;
      micBtn.setAttribute("aria-pressed", st.audio ? "true" : "false");
      micBtn.innerHTML = icon(st.audio ? "mic" : "mic_off");
      micBtn.title = t(st.audio ? "call_mute" : "call_unmute");
    };
    const camBtn = el.querySelector("[data-call-cam]");
    camBtn.onclick = () => {
      st.video = !st.video;
      for (const track of (st.local ? st.local.getVideoTracks() : [])) track.enabled = st.video;
      camBtn.setAttribute("aria-pressed", st.video ? "true" : "false");
      camBtn.innerHTML = icon(st.video ? "cam" : "cam_off");
      camBtn.title = t(st.video ? "call_camera_off" : "call_camera");
      el.querySelector(".call-tile.self").classList.toggle("cam-off", !st.video);
    };

    const controller = { close, state: st };

    (async () => {
      try {
        await openMedia();
      } catch (e) {
        setStatus(t("call_media_error"));
        hintEl.textContent = t("call_media_hint");
        el.querySelectorAll("[data-call-mic],[data-call-cam]").forEach((b) => { b.disabled = true; });
        window.__nexaDirect = controller;
        return;
      }

      try {
        if (!st.call) {
          st.call = await api.startDirectCall(peer.id);
          setStatus(t("call_calling"));
          st.timer = setTimeout(async () => {
            if (st.answered || st.closed) return;
            try { await api.endDirectCall(st.call.id); } catch (e) { /* ya cerrada */ }
            close(t("call_no_answer"));
          }, 45000);
        } else {
          setStatus(t("call_connecting"));
        }
      } catch (e) {
        setStatus(e.message);
        window.__nexaDirect = controller;
        return;
      }

      st.unsub = api.subscribeDirectCallSignals(st.call.id, (sig) => onSignal(sig));
      try {
        const past = await api.directCallSignals(st.call.id);
        for (const sig of past) await onSignal(sig);
      } catch (e) { /* si falla, el tiempo real sigue funcionando */ }

      // Respaldo por si el tiempo real pierde una señal (por ejemplo, si llega
      // mientras el canal todavía se está uniendo): se releen las señales unos
      // segundos y se aplican las que falten, sin repetir las ya vistas.
      st.poll = setInterval(async () => {
        if (st.closed) { clearInterval(st.poll); st.poll = null; return; }
        if (st.pc && st.pc.connectionState === "connected") {
          clearInterval(st.poll); st.poll = null; return;
        }
        try {
          const list = await api.directCallSignals(st.call.id);
          for (const sig of list) await onSignal(sig);
        } catch (e) { /* se reintenta en el siguiente ciclo */ }
      }, 3000);
      setTimeout(() => {
        if (st.poll) { clearInterval(st.poll); st.poll = null; }
      }, 60000);

      if (incoming) {
        try { await api.acceptDirectCall(st.call.id); } catch (e) { /* la señal sigue valiendo */ }
        await send("accept", { name: me.username });
      } else {
        await send("invite", { name: me.username });
      }

      window.__nexaDirect = controller;
    })();

    window.__nexaDirect = controller;
    return controller;
  }

  function listen(ctx) {
    if (window.__nexaDirectListen) return window.__nexaDirectListen;
    const { api, me, t, toast, onEnd } = ctx;
    let unsub = null;
    let banner = null;
    let cleanupBanner = null;

    const removeBanner = () => {
      if (cleanupBanner) { try { cleanupBanner(); } catch (e) { /* ya cerrado */ } cleanupBanner = null; }
      if (banner) { banner.remove(); banner = null; }
    };

    async function show(call) {
      if (window.__nexaDirect) return; // ya hay una llamada en curso
      if (banner) removeBanner();
      let caller = null;
      try { caller = await api.getProfile(call.caller_id); } catch (e) { /* sin perfil */ }
      const name = caller ? caller.username : t("someone");

      banner = document.createElement("div");
      banner.className = "incoming-call";
      banner.setAttribute("role", "dialog");
      banner.setAttribute("aria-label", t("call_incoming"));
      banner.innerHTML = `
        <div class="incoming-info"><span class="call-dot"></span>
          <div><strong>${esc(name)}</strong><span class="muted small">${esc(t("call_incoming"))}</span></div></div>
        <div class="incoming-actions">
          <button type="button" class="btn primary small" data-accept>${esc(t("call_accept"))}</button>
          <button type="button" class="btn ghost small" data-decline>${esc(t("call_decline"))}</button>
        </div>`;
      document.body.appendChild(banner);

      // Si quien llama cuelga antes de contestar, la invitación desaparece.
      cleanupBanner = api.subscribeDirectCallSignals(call.id, (sig) => {
        if (sig && sig.sender_id !== me.id && (sig.kind === "leave" || sig.kind === "end" || sig.kind === "decline")) removeBanner();
      });

      banner.querySelector("[data-decline]").onclick = async () => {
        try { await api.declineDirectCall(call.id); } catch (e) { /* ya cerrada */ }
        try { await api.sendDirectCallSignal(call.id, "decline", {}); } catch (e) { /* sin señal */ }
        removeBanner();
      };
      banner.querySelector("[data-accept]").onclick = () => {
        removeBanner();
        start({ api, me, peer: caller || { id: call.caller_id, username: name }, t, toast, onEnd }, { call, incoming: true });
      };
    }

    unsub = api.subscribeIncomingCalls((call) => { show(call).catch(() => {}); });

    const controller = {
      close() {
        removeBanner();
        if (unsub) { try { unsub(); } catch (e) { /* canal ya cerrado */ } }
        window.__nexaDirectListen = null;
      },
    };
    window.__nexaDirectListen = controller;
    return controller;
  }

  window.NexaDirectCall = { start, listen };
})();
