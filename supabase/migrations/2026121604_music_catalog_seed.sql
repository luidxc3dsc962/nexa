-- =====================================================================
-- NEXA — carga inicial de music_catalog con pistas de licencia verificada
-- =====================================================================
-- Fuente: Wikimedia Commons (archivos alojados allí, con la licencia
-- indicada en la ficha de cada archivo). La mayoría provienen de Free
-- Music Archive y fueron subidos a Commons con licencia CC0.
--
-- Se eligieron solo pistas CC0 1.0 y de dominio público para que se puedan
-- usar sin obligación de atribución. Aun así la app muestra el artista y la
-- licencia en el selector de música.
--
-- Licencias comprobadas el 2026-12-16 con la API de Commons
-- (prop=imageinfo&iiprop=extmetadata → LicenseShortName / UsageTerms):
--   1. Loyalty Freak Music - 01 - Roller Fever ............ CC0
--   2. Loyalty Freak Music - 02 - Dance Robot ACTIVATE .... CC0
--   3. Arrizabalaga, Bravo, Laginestra, Martinez - 01 - Contenido ..... CC0
--   4. Arrizabalaga, Bravo, Laginestra, Martinez - 02 - Petrushka Revisited ... CC0
--   5. Patrick Kilpatrick - Agra (for Bass, Sampler, and Turntable) ... CC0
--   6. Comme Jospin - 09 - Joyeux Anniversaire ........... CC0
--   7. Beethoven - 32 Variations in C Minor, WoO 80 ...... dominio público
--   8. Chopin - Scherzo No. 3 ............................ dominio público
--
-- Nota de producción: esto es contenido de demostración con licencia
-- válida. Para un catálogo grande conviene conectar un proveedor de música
-- licenciada con API propia y credenciales del lado del servidor; aquí no
-- se guarda ninguna clave de proveedor.
--
-- Es idempotente: no duplica filas gracias a la restricción
-- music_catalog_unique (provider, provider_track_id).
-- =====================================================================

insert into public.music_catalog
  (provider, provider_track_id, title, artist, artwork_url, preview_url,
   start_seconds, duration_seconds, license, territories, lyrics, genre, mood)
values
  ('wikimedia_commons', 'File:Loyalty Freak Music - 01 - Roller Fever.ogg',
   'Roller Fever', 'Loyalty Freak Music', '',
   'https://upload.wikimedia.org/wikipedia/commons/7/7c/Loyalty_Freak_Music_-_01_-_Roller_Fever.ogg',
   0, null, 'CC0 1.0', '{WW}', null, 'surf', ''),

  ('wikimedia_commons', 'File:Loyalty Freak Music - 02 - Dance Robot ACTIVATE.ogg',
   'Dance Robot ACTIVATE', 'Loyalty Freak Music', '',
   'https://upload.wikimedia.org/wikipedia/commons/6/6e/Loyalty_Freak_Music_-_02_-_Dance_Robot_ACTIVATE.ogg',
   0, null, 'CC0 1.0', '{WW}', null, 'electrónica', ''),

  ('wikimedia_commons', 'File:Arrizabalaga Bravo Laginestra Martinez - 01 - Contenido.ogg',
   'Contenido', 'Arrizabalaga, Bravo, Laginestra, Martinez', '',
   'https://upload.wikimedia.org/wikipedia/commons/b/bb/Arrizabalaga_Bravo_Laginestra_Martinez_-_01_-_Contenido.ogg',
   0, null, 'CC0 1.0', '{WW}', null, 'jazz', ''),

  ('wikimedia_commons', 'File:Arrizabalaga Bravo Laginestra Martinez - 02 - Petrushka Revisited.ogg',
   'Petrushka Revisited', 'Arrizabalaga, Bravo, Laginestra, Martinez', '',
   'https://upload.wikimedia.org/wikipedia/commons/8/86/Arrizabalaga_Bravo_Laginestra_Martinez_-_02_-_Petrushka_Revisited.ogg',
   0, null, 'CC0 1.0', '{WW}', null, 'jazz', ''),

  ('wikimedia_commons', 'File:Agra (for Bass, Sampler, and Turntable) by Patrick Kilpatrick.ogg',
   'Agra (for Bass, Sampler, and Turntable)', 'Patrick Kilpatrick', '',
   'https://upload.wikimedia.org/wikipedia/commons/9/9e/Agra_%28for_Bass%2C_Sampler%2C_and_Turntable%29_by_Patrick_Kilpatrick.ogg',
   0, null, 'CC0 1.0', '{WW}', null, 'experimental', ''),

  ('wikimedia_commons', 'File:Comme Jospin - 09 - Joyeux Anniversaire.ogg',
   'Joyeux Anniversaire', 'Comme Jospin', '',
   'https://upload.wikimedia.org/wikipedia/commons/8/86/Comme_Jospin_-_09_-_Joyeux_Anniversaire.ogg',
   0, null, 'CC0 1.0', '{WW}', null, 'chanson', ''),

  ('wikimedia_commons', 'File:Beethoven - 32 Variations in C Minor, WoO 80.ogg',
   '32 Variations in C Minor, WoO 80', 'Ludwig van Beethoven', '',
   'https://upload.wikimedia.org/wikipedia/commons/b/b2/Beethoven_-_32_Variations_in_C_Minor%2C_WoO_80.ogg',
   0, null, 'Dominio público', '{WW}', null, 'clásica', ''),

  ('wikimedia_commons', 'File:Chopin - Scherzo No. 3.ogg',
   'Scherzo No. 3', 'Frédéric Chopin', '',
   'https://upload.wikimedia.org/wikipedia/commons/3/30/Chopin_-_Scherzo_No._3.ogg',
   0, null, 'Dominio público', '{WW}', null, 'clásica', '')
on conflict (provider, provider_track_id) do nothing;
