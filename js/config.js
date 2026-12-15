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
};
