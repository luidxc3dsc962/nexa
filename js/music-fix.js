/*
 * NEXA — arreglos de música.
 *
 * 1) Las canciones del catálogo son .ogg de Wikimedia Commons; Safari/iPhone no
 *    las reproducen. new Audio(url) usa la versión .mp3 si hace falta y prueba
 *    la otra si una falla. play() se reintenta con el primer toque.
 * 2) El límite de subida de música es 15 MB. Si eliges un .mp3 más grande, se
 *    recorta al límite (un mp3 cortado sigue siendo válido: suena el principio)
 *    y se avisa en pantalla. Otros formatos no se pueden cortar así.
 */
(() => {
  "use strict";

  const MAX_BYTES = 15 * 1024 * 1024;
  const KEEP_BYTES = Math.floor(14.5 * 1024 * 1024);

  function notice(text) {
    const box = document.getElementById("toasts");
    if (!box) return;
    const n = document.createElement("div");
    n.className = "toast";
    n.textContent = text;
    box.appendChild(n);
    setTimeout(() => { n.classList.add("out"); setTimeout(() => n.remove(), 400); }, 6000);
  }

  document.addEventListener("change", (ev) => {
    const input = ev.target;
    if (!input || input.id !== "musicFile" || !input.files || !input.files[0]) return;
    const file = input.files[0];
    if (file.size <= MAX_BYTES) return;
    const isMp3 = /\.mp3$/i.test(file.name) || file.type === "audio/mpeg";
    if (!isMp3 || typeof DataTransfer === "undefined") return;
    try {
      const cut = new File([file.slice(0, KEEP_BYTES)], file.name, { type: file.type || "audio/mpeg", lastModified: file.lastModified });
      const dt = new DataTransfer();
      dt.items.add(cut);
      input.files = dt.files;
      notice("El mp3 pesaba más de 15 MB: se usó solo el principio de la canción.");
    } catch (e) { /* si falla, la app muestra su aviso normal */ }
  }, true);

  const Native = window.Audio;
  if (!Native || Native.__nexaPatched) return;

  const probe = document.createElement("audio");
  const canOgg = !!(probe.canPlayType && probe.canPlayType('audio/ogg; codecs="vorbis"'));

  function mp3Of(url) {
    const m = String(url).match(/^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons)\/([0-9a-f]\/[0-9a-f]{2})\/([^/?#]+\.og[ga])$/i);
    return m ? `${m[1]}/transcoded/${m[2]}/${m[3]}/${m[3]}.mp3` : null;
  }

  function setup(a, src) {
    const mp3 = mp3Of(src);
    const first = (!canOgg && mp3) ? mp3 : src;
    const second = first === src ? mp3 : src;
    a.addEventListener("error", () => {
      if (a.__fallbackDone || !second) return;
      a.__fallbackDone = true;
      a.src = second;
      a.load();
      if (a.__want) a.play();
    });
    a.src = first;
  }

  function Patched(src) {
    const a = new Native();
    const play = a.play.bind(a);
    const pause = a.pause.bind(a);
    a.play = () => {
      a.__want = true;
      const p = play();
      if (p && p.catch) {
        p.catch((err) => {
          if (err && err.name === "NotAllowedError") {
            const retry = () => { if (a.__want) play().catch(() => {}); };
            document.addEventListener("pointerdown", retry, { once: true });
            document.addEventListener("keydown", retry, { once: true });
          }
        });
      }
      return p;
    };
    a.pause = () => { a.__want = false; pause(); };
    if (src) setup(a, src);
    return a;
  }
  Patched.prototype = Native.prototype;
  Patched.__nexaPatched = true;
  window.Audio = Patched;
})();
