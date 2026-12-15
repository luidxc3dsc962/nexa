const $ = (selector) => document.querySelector(selector);

// Demo profile: saved only in this browser.
const savedName = localStorage.getItem("nexa-display-name");
if (savedName) {
  $("#displayName").textContent = savedName;
  $("#nameInput").value = savedName;
  $(".avatar").textContent = savedName.charAt(0).toUpperCase();
}
$("#saveName").addEventListener("click", () => {
  const name = $("#nameInput").value.trim();
  if (!name) {
    $("#profileNotice").textContent = "Escribe un nombre antes de guardar.";
    return;
  }
  localStorage.setItem("nexa-display-name", name);
  $("#displayName").textContent = name;
  $(".avatar").textContent = name.charAt(0).toUpperCase();
  $("#profileNotice").textContent = "Nombre guardado en este navegador.";
});
$("#profileButton").addEventListener("click", () => {
  document.querySelector("#perfil-info").scrollIntoView({behavior:"smooth"});
});

// Local chat demo. It does not contact a server or other users.
$("#chatForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $("#chatInput");
  const message = input.value.trim();
  if (!message) return;
  const bubble = document.createElement("div");
  bubble.className = "bubble sent";
  bubble.textContent = message;
  $("#chatWindow").appendChild(bubble);
  $("#chatWindow").scrollTop = $("#chatWindow").scrollHeight;
  input.value = "";
});

// Visual-only music control; no audio is included in this starter.
let playing = false;
$("#playButton").addEventListener("click", () => {
  playing = !playing;
  $("#playButton").textContent = playing ? "Ⅱ" : "▶";
  $("#playStatus").textContent = playing
    ? "Vista previa activada · Sin audio"
    : "Reproductor de muestra · Sin audio";
});

// Small guessing game.
let secretNumber = Math.floor(Math.random() * 10) + 1;
$("#guessForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const guess = Number($("#guessInput").value);
  if (!Number.isInteger(guess) || guess < 1 || guess > 10) {
    $("#gameMessage").textContent = "Elige un número del 1 al 10.";
  } else if (guess === secretNumber) {
    $("#gameMessage").textContent = "¡Correcto! 🎉";
  } else {
    $("#gameMessage").textContent = guess < secretNumber ? "Prueba con uno más alto." : "Prueba con uno más bajo.";
  }
});
$("#newGame").addEventListener("click", () => {
  secretNumber = Math.floor(Math.random() * 10) + 1;
  $("#guessInput").value = "";
  $("#gameMessage").textContent = "Nuevo número. ¡Inténtalo!";
});
