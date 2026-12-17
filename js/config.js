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
  // Servidores ICE para las llamadas. Si se deja fuera, se usan servidores STUN
  // públicos de Google, que bastan en la mayoría de las redes. Para redes
  // restrictivas (empresa, datos móviles con NAT simétrico) hace falta un TURN:
  // ICE_SERVERS: [{ urls: "stun:stun.l.google.com:19302" },
  //               { urls: "turn:tu-servidor:3478", username: "...", credential: "..." }],
};
