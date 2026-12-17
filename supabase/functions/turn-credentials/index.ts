// NEXA — credenciales temporales de TURN para las llamadas.
//
// Las llamadas entre dos redes distintas (empresa, datos móviles, NAT
// simétrico) necesitan un servidor TURN. Aquí se piden credenciales de corta
// duración a Cloudflare Realtime TURN y se devuelven al navegador, para no
// poner nunca la clave de TURN en js/config.js.
//
// Las claves se leen en este orden:
//   1. Secretos de la función: TURN_KEY_ID y TURN_KEY_API_TOKEN.
//   2. Tabla privada public.turn_settings (sin políticas RLS, solo la lee el
//      rol de servicio), por si no hay forma de escribir los secretos.
//
// Sin claves responde 503 turn_not_configured y la app sigue usando STUN.
// Documentación:
// https://developers.cloudflare.com/realtime/turn/generate-credentials/
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });

const TTL_SECONDS = 3600;

type TurnKeys = { keyId: string; apiToken: string; source: "env" | "table" };

// Claves de TURN: primero los secretos, luego la tabla privada.
async function loadTurnKeys(): Promise<TurnKeys | null> {
  const envKeyId = Deno.env.get("TURN_KEY_ID")?.trim();
  const envToken = Deno.env.get("TURN_KEY_API_TOKEN")?.trim();
  if (envKeyId && envToken) {
    return { keyId: envKeyId, apiToken: envToken, source: "env" };
  }

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return null;

  try {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    const { data } = await admin
      .from("turn_settings")
      .select("key_id, api_token")
      .eq("id", 1)
      .maybeSingle();
    const keyId = typeof data?.key_id === "string" ? data.key_id.trim() : "";
    const apiToken = typeof data?.api_token === "string" ? data.api_token.trim() : "";
    if (keyId && apiToken) return { keyId, apiToken, source: "table" };
  } catch (_e) {
    // Si la tabla no existe o falla la lectura, se sigue como no configurado.
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const keys = await loadTurnKeys();
  if (!keys) {
    return json({
      error: "turn_not_configured",
      detail: "Faltan las claves de TURN en los secretos de la función y en turn_settings.",
    }, 503);
  }

  // Solo personas con sesión: las credenciales de TURN son de uso interno.
  const auth = req.headers.get("Authorization") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  let userId: string | null = null;
  if (supabaseUrl && anonKey) {
    const token = auth.replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "unauthorized" }, 401);
    const sb = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
    const { data, error } = await sb.auth.getUser(token);
    if (error || !data?.user) return json({ error: "unauthorized" }, 401);
    userId = data.user.id;
  }

  const body: Record<string, unknown> = { ttl: TTL_SECONDS };
  if (userId) body.customIdentifier = userId;

  const generateUrl =
    "https://rtc.live.cloudflare.com/v1/turn/keys/" +
    encodeURIComponent(keys.keyId) +
    "/credentials/generate-ice-servers";

  let resp: Response;
  try {
    resp = await fetch(generateUrl, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + keys.apiToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    return json({
      error: "turn_unreachable",
      detail: String(e instanceof Error ? e.message : e).slice(0, 200),
    }, 502);
  }

  if (!resp.ok) {
    const detail = (await resp.text()).slice(0, 300);
    return json({ error: "turn_provider_error", status: resp.status, detail }, 502);
  }

  const data = await resp.json().catch(() => null);
  const servers = Array.isArray(data?.iceServers) ? data.iceServers : [];
  if (!servers.length) return json({ error: "turn_empty_response" }, 502);

  return json({ iceServers: servers, ttl: TTL_SECONDS });
});
