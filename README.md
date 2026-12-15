# NEXA — red social

NEXA es una red social con identidad propia, inspirada en Instagram. Está hecha con HTML, CSS y JavaScript (sin frameworks) y usa Supabase para los usuarios, las publicaciones y los mensajes.

## Funciones

| Función | Qué incluye |
| --- | --- |
| Inicio | Publicaciones de las personas que sigues y tus propias publicaciones |
| Perfiles | Foto, nombre, biografía, contadores de seguidores y seguidos, cuadrícula de publicaciones |
| Publicaciones | Subida de fotos y videos con descripción; puedes eliminarlas |
| Historias | Fotos o videos que desaparecen a las 24 horas, con visor a pantalla completa |
| Reels | Videos verticales con reproducción automática al desplazarte |
| Mensajes | Chat privado entre usuarios, en tiempo real con Supabase |
| Me gusta y comentarios | Botón de me gusta (o doble toque en la foto) y comentarios |
| Buscar | Personas por usuario o nombre, publicaciones por descripción y sección Explorar |
| Notificaciones | Nuevos seguidores, me gusta y comentarios, con contador de no leídas |
| Música | Canción en tu perfil: enlace (Spotify, YouTube, SoundCloud…) o archivo de audio |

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
└── supabase/schema.sql Base de datos, seguridad y almacenamiento
```

## Estado

Versión 0.2 — todas las funciones principales funcionan en modo demo y con Supabase. Próximas ideas: editar descripciones, borrar comentarios desde la interfaz, cuentas privadas, carrusel de varias fotos y notificaciones push.
