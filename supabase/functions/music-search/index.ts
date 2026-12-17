// NEXA — búsqueda de música para las historias (Spotify y YouTube).
//
// Devuelve pistas para el selector de música que ya existe en el editor de
// historias. Solo se muestran dentro del reproductor oficial de cada servicio:
// Spotify con su iframe (/embed/track/ID) y YouTube con su iframe
// (/embed/VIDEO_ID). No se descarga ni se extrae audio.
//
// Secretos opcionales (basta uno de los dos):
//   SPOTIFY_CLIENT_ID y SPOTIFY_CLIENT_SECRET  → búsqueda en Spotify
//   YOUTUBE_API_KEY                            → búsqueda en YouTube
//
// Sin secretos responde 503 provider_not_configured y la app deja pegar el
// enlace de la canción, que funciona igual sin claves.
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

let spotifyToken: { value: string; at: number } | null = null;

async function getSpotifyToken(id: string, secret: string): Promise<string> {
  if (spotifyToken && Date.now() - spotifyToken.at < 50 * 60 * 1000) return spotifyToken.value;
  const basic = btoa(`${id}:${secret}`);
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error(`spotify_token_${res.status}`);
  const data = await res.json();
  if (!data?.access_token) throw new Error("spotify_token_empty");
  spotifyToken = { value: data.access_token, at: Date.now() };
  return data.access_token;
}

type Track = {
  provider: "spotify" | "youtube";
  provider_type: string;
  provider_track_id: string;
  title: string;
  artist: string;
  artwork_url: string;
  preview_url: string;
  external_url: string;
  license: string;
};

async function searchSpotify(q: string, limit: number): Promise<Track[]> {
  const id = Deno.env.get("SPOTIFY_CLIENT_ID");
  const secret = Deno.env.get("SPOTIFY_CLIENT_SECRET");
  if (!id || !secret) return [];
  const token = await getSpotifyToken(id, secret);
  const params = new URLSearchParams({ q, type: "track", limit: String(limit) });
  const res = await fetch(`https://api.spotify.com/v1/search?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`spotify_search_${res.status}`);
  const data = await res.json();
  const items = data?.tracks?.items ?? [];
  return items.filter((t: any) => t?.id).map((t: any) => ({
    provider: "spotify" as const,
    provider_type: "track",
    provider_track_id: t.id,
    title: t.name ?? "",
    artist: (t.artists ?? []).map((a: any) => a.name).filter(Boolean).join(", "),
    artwork_url: t.album?.images?.[0]?.url ?? t.album?.images?.[1]?.url ?? "",
    preview_url: t.preview_url ?? "",
    external_url: t.external_urls?.spotify ?? "",
    license: "Spotify",
  }));
}

async function searchYouTube(q: string, limit: number): Promise<Track[]> {
  const key = Deno.env.get("YOUTUBE_API_KEY");
  if (!key) return [];
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoCategoryId: "10",
    maxResults: String(limit),
    q,
    key,
  });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`);
  if (!res.ok) throw new Error(`youtube_search_${res.status}`);
  const data = await res.json();
  const items = data?.items ?? [];
  return items.filter((v: any) => v?.id?.videoId).map((v: any) => ({
    provider: "youtube" as const,
    provider_type: "video",
    provider_track_id: v.id.videoId,
    title: v.snippet?.title ?? "",
    artist: v.snippet?.channelTitle ?? "",
    artwork_url: v.snippet?.thumbnails?.medium?.url ?? v.snippet?.thumbnails?.default?.url ?? "",
    preview_url: "",
    external_url: `https://www.youtube.com/watch?v=${v.id.videoId}`,
    license: "YouTube",
  }));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Solo personas con sesión, para no dejar la cuota abierta a cualquiera.
  const auth = req.headers.get("Authorization") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (supabaseUrl && anonKey) {
    const token = auth.replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "unauthorized" }, 401);
    const sb = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
    const { data, error } = await sb.auth.getUser(token);
    if (error || !data?.user) return json({ error: "unauthorized" }, 401);
  }

  const spotifyReady = Boolean(Deno.env.get("SPOTIFY_CLIENT_ID") && Deno.env.get("SPOTIFY_CLIENT_SECRET"));
  const youtubeReady = Boolean(Deno.env.get("YOUTUBE_API_KEY"));
  if (!spotifyReady && !youtubeReady) {
    return json({
      error: "provider_not_configured",
      detail: "Faltan SPOTIFY_CLIENT_ID y SPOTIFY_CLIENT_SECRET, o YOUTUBE_API_KEY.",
    }, 503);
  }

  let payload: any = {};
  try {
    payload = await req.json();
  } catch (_e) {
    payload = {};
  }

  const q = String(payload?.q ?? "").trim().slice(0, 80);
  if (!q) return json({ tracks: [], notConfigured: false });
  const limit = Math.min(Math.max(Number(payload?.limit) || 10, 1), 20);

  const warnings: string[] = [];
  const results = await Promise.all([
    searchSpotify(q, limit).catch((e) => {
      warnings.push(String(e instanceof Error ? e.message : e));
      return [] as Track[];
    }),
    searchYouTube(q, limit).catch((e) => {
      warnings.push(String(e instanceof Error ? e.message : e));
      return [] as Track[];
    }),
  ]);

  const tracks = results.flat();
  return json({ tracks, warnings, notConfigured: false });
});
