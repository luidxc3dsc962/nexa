/*
 * NEXA — arreglo de música.
 *
 * Las canciones del catálogo son archivos .ogg de Wikimedia Commons. Safari y
 * iPhone no reproducen .ogg, por eso no se escuchaban. Este archivo envuelve
 * new Audio(url): si el navegador no soporta .ogg usa la versión .mp3 que
 * Wikimedia genera, y si una versión falla prueba la otra. También reintenta
 * play() con el primer toque cuando el navegador bloquea el audio automático.
 */
(() => {
  "use strict";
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
