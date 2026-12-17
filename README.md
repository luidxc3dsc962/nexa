# NEXA — red social

NEXA es una red social con identidad propia, inspirada en Instagram. Está hecha con HTML, CSS y JavaScript (sin frameworks) y usa Supabase para los usuarios, las publicaciones y los mensajes.

## Funciones

| Función | Qué incluye |
| --- | --- |
| Inicio | Publicaciones de las personas que sigues y tus propias publicaciones |
| Perfiles | Foto, nombre, biografía, contadores de seguidores y seguidos, cuadrícula de publicaciones |
| Publicaciones | Subida de fotos y videos con descripción; puedes eliminarlas |
| Historias | Fotos o videos que desaparecen a las 24 horas, con visor a pantalla completa, editor de capas (texto, stickers, dibujo, rotar) y audiencia por historia |
| Cerca de amigos | Lista privada por usuario: solo esas personas ven las historias marcadas como Cerca de amigos (RLS en la base de datos) |
| Destacados | Historias guardadas en el perfil, respetando la audiencia original de cada historia |
| Archivo | Todas tus historias con sus vistas, para destacarlas o eliminarlas |
| Reels | Videos verticales con reproducción automática al desplazarte |
| Mensajes | Chat privado entre usuarios, en tiempo real con Supabase |
| Me gusta y comentarios | Botón de me gusta (o doble toque en la foto) y comentarios |
| Buscar | Personas por usuario o nombre, publicaciones por descripción y sección Explorar |
| Notificaciones | Nuevos seguidores, me gusta y comentarios, con contador de no leídas |
| Música | Canción en tu perfil: enlace (Spotify, YouTube, SoundCloud…) o archivo de audio |

## Historias, Cerca de amigos y destacados

Cada historia tiene una audiencia: `followers` (tu historia), `close_friends` (Cerca de amigos) o `custom` (personas elegidas). El editor permite añadir texto con color, stickers, dibujo a mano, rotar la foto o video y elegir música del catálogo con licencia.

La seguridad no depende del navegador: la política RLS de `stories` usa la función `can_view_story(id)`, que deja pasar al dueño y a quien cumpla la audiencia (seguidores, lista de Cerca de amigos o lista personalizada). Añadir una historia de Cerca de amigos a un destacado **no** la hace pública: `highlight_items` también se filtra con `can_view_story`.

Las historias restringidas se guardan en el bucket privado `stories` y se sirven con URLs firmadas; las historias públicas siguen usando el bucket público `media`.

### Aplicar la migración

La migración [`supabase/migrations/2026121601_stories_close_friends.sql`](supabase/migrations/2026121601_stories_close_friends.sql) añade las tablas `close_friends`, `story_audience`, `story_views`, `story_reactions`, `story_highlights`, `highlight_items` y `music_catalog`, las columnas nuevas de `stories`, las políticas RLS, el bucket privado `stories` y la función `purge_expired_stories()`. No borra datos existentes.

```bash
# con la CLI de Supabase, desde la raíz del repositorio
supabase link --project-ref <tu-project-ref>
supabase db push
```

También puedes pegar el archivo en **SQL Editor** del panel de Supabase y pulsar **Run**.

El catálogo de música (`music_catalog`) empieza vacío: hay que cargar pistas con licencia (proveedor, `provider_track_id`, `preview_url` y licencia) para que aparezcan en el editor. La app no descarga audio de Spotify ni de Apple Music.

## Estado de la conexión

Esta copia ya está conectada al proyecto de Supabase **PAXIIG** (`js/config.js`), con el esquema de `supabase/schema.sql` instalado.

## Modo demo

Si dejas vacías las claves de `js/config.js`, la app funciona en **modo demo**: las cuentas, publicaciones y mensajes se guardan solo en tu navegador (IndexedDB). Incluye tres cuentas de ejemplo (`nexa`, `luna.art` y `marco.dev`) que responden a tus mensajes de forma automática.

Abre la app con un servidor local:

```bash
# Opción 1: Python
python3 -m http.server 8000
# Opción 2: Node
npx serve .
```

Luego entra a <http://localhost:8000> y crea una cuenta.

También puedes publicarla gratis con **GitHub Pages**: Settings → Pages → Branch `main` / carpeta `/ (root)`.

## Conectar Supabase (red real)

1. Crea un proyecto en [supabase.com](https://supabase.com).
2. Ve a **SQL Editor → New query**, pega el contenido de [`supabase/schema.sql`](supabase/schema.sql) y pulsa **Run**. Esto crea las tablas, las reglas de seguridad (RLS), las notificaciones automáticas, el chat en tiempo real y el almacenamiento `media` para fotos, videos y audio.
3. En **Project Settings → API** copia la *Project URL* y la clave *anon public*.
4. Pégalas en [`js/config.js`](js/config.js):

   ```js
   window.NEXA_CONFIG = {
     SUPABASE_URL: "https://tu-proyecto.supabase.co",
     SUPABASE_ANON_KEY: "tu-clave-anon",
   };
   ```

5. En **Authentication → URL Configuration**, pon como *Site URL* la dirección donde publiques la app (por ejemplo, la de GitHub Pages). Si no quieres confirmación por correo durante las pruebas, desactiva **Confirm email** en *Authentication → Providers → Email*.

La clave `anon` es pública por diseño: la seguridad la garantizan las reglas RLS del esquema. **Nunca** pongas la clave `service_role` en el código.

## Estructura

```text
├── index.html          Estructura de la app
├── css/styles.css      Estilos (tema oscuro, adaptable a móvil)
├── js/config.js        Claves de Supabase (vacías = modo demo)
├── js/api.js           Capa de datos: Supabase o modo demo
├── js/app.js           Interfaz, rutas y vistas
├── supabase/schema.sql Base de datos, seguridad y almacenamiento
└── supabase/migrations Migraciones posteriores al esquema inicial
```

## Estado

Versión 0.3 — historias con editor, audiencias, Cerca de amigos, destacados y archivo, en modo demo y con Supabase. Pendiente: chats de grupo, llamadas de voz y video, canales de difusión, centro de notificaciones unificado y carga real del catálogo de música con licencia.
