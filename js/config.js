/*
 * Configuración de NEXA
 * ---------------------
 * Si dejas estos valores vacíos, la app funciona en "modo demo":
 * las cuentas, publicaciones y mensajes se guardan solo en este navegador.
 *
 * Para usar la red social real:
 * 1. Crea un proyecto en https://supabase.com
 * 2. Ejecuta el archivo supabase/schema.sql en el SQL Editor.
 * 3. Copia aquí la "Project URL" y la clave "anon public"
 *    (Project Settings → API). La clave anon es pública: la seguridad
 *    la garantizan las reglas RLS del esquema.
 */
window.NEXA_CONFIG = {
  SUPABASE_URL: "https://mxudnluyvcegjbcyhyad.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_0BnyabTCcbtHeyurcM6j-g_V7H-86uW",
  // Servidores ICE para las llamadas. Si se deja fuera, la app pide
  // credenciales temporales a la función Edge "turn-credentials", que habla con
  // Cloudflare Realtime TURN. Para eso hay que definir allí los secretos
  // TURN_KEY_ID y TURN_KEY_API_TOKEN (ver README). Sin TURN, se usa STUN y las
  // llamadas entre redes restrictivas no conectan.
  //
  // También se puede fijar un TURN a mano aquí (tiene prioridad sobre la
  // función), pero la clave quedaría visible en el navegador:
  // ICE_SERVERS: [{ urls: "stun:stun.l.google.com:19302" },
  //               { urls: "turn:tu-servidor:3478", username: "...", credential: "..." }],

  // Nombres de las funciones Edge. Cámbialos solo si las renombras.
  TURN_FUNCTION: "turn-credentials",
  MUSIC_FUNCTION: "music-search",
};
