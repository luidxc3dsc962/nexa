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
| Mensajes | Chat privado y de grupo, en tiempo real, con edición y eliminación de mensajes, emojis, archivos y notas de voz |
| Notas | Mensajes breves que duran 24 horas y se comparten entre seguidores mutuos |
| Presencia y llamadas | Indicador de actividad en el chat y opción para unirse a llamadas grupales activas |
| Me gusta y comentarios | Botón de me gusta (o doble toque en la foto) y comentarios |
| Buscar | Personas por usuario o nombre, publicaciones por descripción y sección Explorar |
| Notificaciones | Nuevos seguidores, me gusta y comentarios, con contador de no leídas |
| Música | Canción en tu perfil: enlace (Spotify, YouTube, SoundCloud…) o archivo de audio |

## Historias, Cerca de amigos y destacados

Cada historia tiene una audiencia: `followers` (tu historia), `close_friends` (Cerca de amigos) o `custom` (personas elegidas). El editor permite añadir texto con color, stickers, dibujo a mano, rotar la foto o video y elegir música del catálogo con licencia; la pista elegida se muestra en el lienzo con su título y artista, y se puede quitar antes de publicar.

La seguridad no depende del navegador: la política RLS de `stories` usa la función `can_view_story_row()`, que deja pasar al dueño y a quien cumpla la audiencia (seguidores, lista de Cerca de amigos o lista personalizada). Añadir una historia de Cerca de amigos a un destacado **no** la hace pública: `highlight_items` también se filtra con `can_view_story`.

Las historias restringidas se guardan en el bucket privado `stories` y se sirven con URLs firmadas; las historias públicas siguen usando el bucket público `media`.

### Aplicar las migraciones

Hay que aplicar los archivos de `supabase/migrations` en orden. Ninguno borra datos existentes.

1. [`2026121601_stories_close_friends.sql`](supabase/migrations/2026121601_stories_close_friends.sql) añade las tablas `close_friends`, `story_audience`, `story_views`, `story_reactions`, `story_highlights`, `highlight_items` y `music_catalog`, las columnas nuevas de `stories`, las políticas RLS, el bucket privado `stories` y la función `purge_expired_stories()`.
2. [`2026121602_stories_read_returning.sql`](supabase/migrations/2026121602_stories_read_returning.sql) corrige la política de lectura de `stories` para que `insert ... returning` funcione: sin esto, publicar una historia desde la app con una cuenta real fallaba con `42501 new row violates row-level security policy`. La comprobación de acceso pasa a `can_view_story_row(id, user_id, audience, expires_at)`, que usa los valores de la propia fila.
3. [`2026121603_stories_storage_privacy.sql`](supabase/migrations/2026121603_stories_storage_privacy.sql) limita la política antigua `Public media viewing` a los buckets `avatars` y `posts`. Antes incluía `stories`, así que cualquiera, incluso sin sesión, podía descargar el archivo de una historia de Cerca de amigos con su URL directa.
4. [`2026121604_music_catalog_seed.sql`](supabase/migrations/2026121604_music_catalog_seed.sql) carga 8 pistas con licencia verificada (CC0 1.0 y dominio público) de Wikimedia Commons, con título, artista, licencia y URL de audio. Es idempotente.
5. [`2026121605_security_hardening.sql`](supabase/migrations/2026121605_security_hardening.sql) revoca el `EXECUTE` público de `public.rls_auto_enable()` (utilidad interna de Supabase que quedaba expuesta por `/rest/v1/rpc/rls_auto_enable` para `anon` y `authenticated`) y lo deja solo para `service_role`. Las funciones `can_view_story*` siguen accesibles para `authenticated` porque las políticas RLS las necesitan.
6. [`2026121606_stories_read_authenticated.sql`](supabase/migrations/2026121606_stories_read_authenticated.sql) acota la política `stories_read` al rol `authenticated`. Antes se aplicaba a todos los roles y una lectura sin sesión devolvía `401 permission denied for function can_view_story_row` en vez de una lista vacía. Los clientes anónimos ya no reciben datos de historias ni errores de permisos.
7. [`2026121607_group_chats.sql`](supabase/migrations/2026121607_group_chats.sql) añade la base de los chats de grupo: tablas `conversations` y `conversation_members`, la columna `messages.conversation_id` (nulo en los mensajes directos, que no se tocan), el disparador que mete al creador como propietario y las políticas RLS de grupos y de mensajes de grupo.
8. [`2026121608_conversations_read_returning.sql`](supabase/migrations/2026121608_conversations_read_returning.sql) deja que el creador lea siempre su grupo para que `insert ... returning` funcione al crearlo (el disparador de membresía es `AFTER INSERT`, así que la política no lo veía y el alta devolvía `42501`).
9. [`2026121609_group_messages_members_only.sql`](supabase/migrations/2026121609_group_messages_members_only.sql) exige pertenencia vigente para leer mensajes de grupo. Antes quien salía o era expulsado seguía leyendo los mensajes que había escrito.
10. [`2026121610_conversation_read_state.sql`](supabase/migrations/2026121610_conversation_read_state.sql) añade `conversation_members.last_read_at` para contar no leídos por grupo, con política para que cada persona actualice solo su propia fila y permiso de escritura solo sobre esa columna.
11. [`2026121611_group_unread_count.sql`](supabase/migrations/2026121611_group_unread_count.sql) crea `group_unread_count()`, que devuelve cuántos mensajes de grupo sin leer tiene quien llama, sin exponer los datos de otros grupos.
12. [`2026121612_notifications_center_calls.sql`](supabase/migrations/2026121612_notifications_center_calls.sql) amplía `notifications` con los avisos de mensaje directo, mensaje de grupo, alta en un grupo y llamada de grupo, y crea `group_calls` y `group_call_signals` para señalizar las llamadas. Solo los miembros del grupo pueden leer y escribir sus señales.
13. [`2026121613_broadcast_channels.sql`](supabase/migrations/2026121613_broadcast_channels.sql) crea los canales de difusión: `broadcast_channels` (nombre, descripción y propietario), `broadcast_subscribers` y `broadcast_posts`. Solo el propietario publica; solo sus suscriptores leen las publicaciones, y el aviso `channel_post` llega a los suscriptores.
14. [`2026121614_channel_scheduled_posts.sql`](supabase/migrations/2026121614_channel_scheduled_posts.sql) añade `publish_at` y `notified_at` a `broadcast_posts` para programar publicaciones. La política de lectura deja ver la publicación solo cuando llega su hora (el propietario la ve siempre) y `process_channel_post()` / `publish_due_channel_posts()` crean el aviso y el correo justo cuando toca, sin depender de un cron.
15. [`2026121615_channel_email_outbox.sql`](supabase/migrations/2026121615_channel_email_outbox.sql) crea la cola `channel_email_outbox`: una fila por suscriptor y publicación, privada para el cliente (solo `service_role`), y hace que `process_channel_post()` la llene al publicar.
16. [`2026121616_direct_calls.sql`](supabase/migrations/2026121616_direct_calls.sql) añade las llamadas directas uno a uno: `direct_calls` (quien llama, quien recibe, estado y fin) y `direct_call_signals` para la señalización. Solo los dos participantes leen y escriben, y el aviso `direct_call` llega a quien recibe.
17. [`2026121701_chat_attachments.sql`](supabase/migrations/2026121701_chat_attachments.sql) añade las columnas de adjunto a `messages` (`attachment_path`, `attachment_type`, `attachment_name`, `attachment_mime`, `attachment_bytes`), permite el cuerpo vacío solo cuando hay adjunto y crea el bucket privado `chat` con RLS: solo los dos participantes de un chat directo o los miembros del grupo pueden subir y firmar sus archivos.
18. [`2026121702_turn_settings.sql`](supabase/migrations/2026121702_turn_settings.sql) guarda las credenciales TURN del servidor fuera del frontend y solo permite su lectura a las funciones de servicio.
19. [`2026121703_username_taken.sql`](supabase/migrations/2026121703_username_taken.sql) añade una función para comprobar nombres de usuario disponibles sin exponer perfiles.
20. [`2026121802_notes_presence_message_actions.sql`](supabase/migrations/2026121802_notes_presence_message_actions.sql) añade Notas de 24 horas visibles para seguidores mutuos, permisos protegidos para editar y borrar mensajes propios, limpieza segura de adjuntos borrados, publicación en tiempo real y exclusión mutua de llamadas activas por grupo.

```bash
# con la CLI de Supabase, desde la raíz del repositorio
supabase link --project-ref <tu-project-ref>
supabase db push
```

También puedes pegar cada archivo en **SQL Editor** del panel de Supabase y pulsar **Run**.

El catálogo de música (`music_catalog`) se llena desde un proveedor de música licenciada o con pistas propias. Las incluidas son de demostración: CC0 y dominio público, verificadas con la API de Wikimedia Commons. Para un catálogo grande conviene conectar un proveedor con API y credenciales del lado del servidor. La app no descarga audio de Spotify ni de Apple Music y no guarda claves de proveedor en el frontend.

## Fotos, videos y archivos en el chat

Los mensajes directos y de grupo aceptan una foto, un video, un audio o un archivo de hasta 25 MB. El archivo se sube al bucket privado `chat` y el mensaje guarda solo la ruta; la app pide enlaces firmados de una hora (`createSignedUrls`) para mostrarlo. Las rutas siguen dos convenciones que las políticas RLS comprueban:

- `d/<uuid>_<uuid>/archivo`: chat directo entre esas dos cuentas.
- `g/<conversation_id>/archivo`: chat del grupo, válido mientras se sea miembro.

Nadie sin sesión puede leer esos archivos y el enlace caduca. Para que funcione hay que aplicar la migración 17, que crea el bucket `chat`.

En Mensajes también se puede grabar una nota de voz (requiere permiso de micrófono y una conexión HTTPS), insertar emojis desde el selector y editar o eliminar mensajes enviados por la cuenta actual. Los adjuntos de audio se muestran con controles de reproducción; GIF, imágenes, videos y otros archivos siguen usando el selector de adjuntos.

## Música de Spotify y YouTube en las historias

Cada persona elige la música de su historia. Hay tres caminos:

1. Catálogo propio (`music_catalog`), que suena con el reproductor de audio de la app.
2. Enlace de Spotify o YouTube pegado a mano: no necesita claves. Se reconoce la URL y la historia muestra el reproductor oficial incrustado ([embeds de Spotify](https://developer.spotify.com/business/documentation/embeds/tutorials/creating-an-embed) y `youtube.com/embed/...`).
3. Búsqueda en Spotify y YouTube desde la app, que usa la función Edge `music-search`.

El audio de Spotify y YouTube no se descarga ni se extrae: se muestra su reproductor oficial y hace falta conexión para que suene. La búsqueda necesita credenciales de servidor:

- `SPOTIFY_CLIENT_ID` y `SPOTIFY_CLIENT_SECRET` de una app de Spotify, con el flujo [client credentials de la Web API](https://developer.spotify.com/business/documentation/web-api/concepts/client-credentials-flow) y la [búsqueda](https://developer.spotify.com/business/documentation/web-api/reference/search). Una cuenta normal de Spotify no sirve para buscar: hace falta una app creada en el panel de desarrolladores.
- `YOUTUBE_API_KEY` es opcional; sin ella solo se busca en Spotify.

Sin esas claves la app sigue funcionando y se puede pegar el enlace.

## Función TURN para las llamadas

`js/config.js` puede seguir llevando `ICE_SERVERS` a mano. Si se deja vacío, la app pide credenciales temporales a la función Edge `turn-credentials`, que las genera con Cloudflare TURN y nunca expone el token en el navegador. Si la función no está desplegada o falla, la llamada sigue con STUN; y si no se genera ni un candidato, la llamada lo dice en vez de esperar 18 segundos.

Secretos que hay que poner en Supabase, en *Edge Functions → Secrets*:

- `TURN_KEY_ID` y `TURN_KEY_API_TOKEN`: se crean en el panel de Cloudflare, en *Realtime → TURN*, y se usan según la [API de credenciales de Cloudflare](https://developers.cloudflare.com/realtime/turn/generate-credentials/).

Si no se pueden escribir esos secretos, la función también lee la tabla
`public.turn_settings` (una sola fila con `id = 1`, `key_id` y `api_token`). La
tabla tiene RLS activado, no tiene políticas y no concede permisos a `anon` ni a
`authenticated`, así que solo la lee el rol de servicio. Los secretos, si
existen, tienen prioridad sobre la tabla. Para cambiar las claves sin tocar
código basta con un `update` en esa fila desde el editor SQL.

Para desplegar las dos funciones nuevas:

```bash
supabase functions deploy turn-credentials
supabase functions deploy music-search
```

## Chats de grupo

Base de datos lista y probada: `conversations` guarda el grupo (título y creador),
`conversation_members` quién está dentro y con qué rol, y cada mensaje de grupo es
una fila de `messages` con `conversation_id` y `receiver_id` nulo. Los mensajes
directos siguen igual, sin reescribir ni borrar nada.

Reglas comprobadas con cuentas reales: el creador entra como propietario; solo el
propietario añade o quita miembros, renombra y borra el grupo; cualquier miembro
escribe y lee; quien no es miembro no ve el grupo, ni sus mensajes, ni puede
escribir en él; al salir o ser expulsado se pierde el acceso, incluidos los
mensajes propios.

La interfaz ya está construida y probada con cuentas reales: en Mensajes convive
la lista de mensajes directos con la de grupos, se crea un grupo con el selector de
personas, cada mensaje muestra el nombre de quien lo escribió, el propietario abre
el panel de miembros para añadir o quitar gente, y desde la cabecera puede renombrar
o borrar el grupo; cualquier miembro puede salir. Los no leídos se cuentan por grupo
(solo los mensajes posteriores a la última lectura y de otras personas, para no
heredar el historial al entrar) y se suman al total del icono de Mensajes. Los
mensajes y los cambios de grupo llegan en tiempo real, con la suscripción filtrada
por conversación para no filtrar datos de otros grupos.

## Centro de notificaciones

Un solo listado reúne todo lo que pasa: nuevos seguidores, me gusta, comentarios,
mensajes directos, mensajes de grupo, altas en un grupo y llamadas de grupo. Cada
aviso dice quién lo hizo y, cuando es de un grupo, en qué grupo; al pulsarlo lleva
al chat o al grupo correspondiente. El icono de Notificaciones se actualiza solo
cuando llega un aviso, y abrir un chat marca como leídos sus avisos.

## Canales de difusión

Cada canal tiene un administrador —quien lo crea— y sus suscriptores. El
administrador publica avisos; los suscriptores los leen y reciben un aviso en el
centro de notificaciones que lleva al canal. Quien no está suscrito ve el nombre, la
descripción y el número de suscriptores, pero no las publicaciones: la restricción
está en las políticas RLS de `broadcast_posts`, no solo en la interfaz, así que pedir
las publicaciones por la API tampoco las devuelve. Tampoco puede publicar: el alta
exige `is_channel_owner`, y la base rechaza el intento aunque se llame a la API
directamente. Abrir un canal marca como leídos sus avisos y las publicaciones nuevas
llegan en tiempo real a los suscriptores.

El administrador puede programar una publicación: el campo de fecha de la barra de
escritura guarda la hora y la publicación queda oculta para los suscriptores hasta
ese momento (`publish_at`), con una etiqueta «Programada» y un botón para cancelarla.
La base aplica la espera en la política de lectura, así que pedir las publicaciones
por la API tampoco adelanta nada; el aviso y el correo se crean justo al llegar la
hora.

Cada publicación avisa a los suscriptores también por correo. Al publicarse (o al
llegar su hora si estaba programada) se encola un correo por suscriptor en
`channel_email_outbox`, una tabla privada que solo puede leer `service_role`. El envío
lo hace la función [`supabase/functions/channel-email`](supabase/functions/channel-email/index.ts),
que habla con Resend. Para que salgan los correos hay que definir el secreto
`RESEND_API_KEY` en el proyecto (y, si quieres otro remitente, `CHANNEL_EMAIL_FROM`);
sin ese secreto la función responde `503 email_provider_not_configured` y no se envía
nada. La clave nunca vive en el frontend.

## Llamadas directas

Además de las llamadas de grupo, cada chat directo tiene su botón de llamada en la
cabecera. Es una llamada uno a uno con WebRTC y la misma señalización por Supabase
Realtime, en `direct_calls` y `direct_call_signals`, que solo pueden leer y escribir
los dos participantes: nadie más ve la llamada ni sus señales. Quien recibe ve un
aviso para aceptar o rechazar, y quien llama escucha el tono hasta que contestan; si
nadie contesta en 45 segundos, la llamada se cierra sola. Al colgar se guarda el
final y se avisa a la otra parte. La cámara y el micrófono se encienden solo al
pulsar el botón, no se graba nada y las pistas se apagan al cerrar.

Las llamadas usan servidores ICE públicos de Google por defecto. Si la red de alguna
de las dos personas es restrictiva (empresa, NAT simétrico, algunos datos móviles) la
conexión de medios no se abre: en ese caso la llamada muestra a los 18 segundos que
no se pudo conectar el audio y el vídeo, en vez de quedarse «preparando», y hace
falta un servidor TURN. Se puede configurar en `js/config.js` con
`ICE_SERVERS`, sin tocar el código, o dejar que la función `turn-credentials`
pida credenciales temporales a Cloudflare TURN (ver más arriba). La señalización se relee cada pocos segundos
hasta que la llamada conecta, así que una señal perdida no deja la llamada colgada.

## Llamadas de grupo

Desde la cabecera de un grupo, el botón de llamada inicia una llamada de grupo o
se une a la que ya está en curso. Es WebRTC de malla: cada participante se conecta
con los demás y la señalización viaja por Supabase Realtime, en la tabla
`group_call_signals`, que solo pueden leer y escribir los miembros del grupo. La
cámara y el micrófono se encienden únicamente cuando la persona pulsa el botón;
no se graba nada y al cerrar la llamada se apagan las pistas. El propietario que
inicia la llamada la cierra al colgar y los demás reciben el aviso. Si el navegador
no da acceso a cámara o micrófono, la llamada no se inicia y se muestra el motivo.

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
├── js/direct-calls.js  Llamadas directas uno a uno (WebRTC y señalización)
├── supabase/functions  Funciones Edge (correo de canales, TURN y búsqueda de música)
├── supabase/schema.sql Base de datos, seguridad y almacenamiento
└── supabase/migrations Migraciones posteriores al esquema inicial
```

## Estado

Versión 0.9 — historias con editor, audiencias, Cerca de amigos, destacados y archivo, catálogo de música con licencia, chats de grupo con miembros, no leídos y tiempo real, centro de notificaciones unificado con respuesta rápida, llamadas de grupo y llamadas directas uno a uno con WebRTC, canales de difusión con suscriptores, publicaciones solo para administradores, publicaciones programadas y aviso por correo a los suscriptores.
