-- NEXA — comprobar si un nombre de usuario está libre antes de registrarse.
--
-- La app lo consultaba con un select normal sobre profiles, pero esa tabla solo
-- deja leer a usuarios con sesión (política profiles_read para authenticated), y
-- quien se registra todavía no tiene sesión: el select devolvía vacío y el
-- registro seguía, así que a la persona le cambiaban el nombre sin avisar.
-- Esta función corre como dueño de la tabla y solo devuelve un booleano.
create or replace function public.username_taken(name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.username = lower(btrim(coalesce(name, '')))
  );
$$;

revoke all on function public.username_taken(text) from public;
grant execute on function public.username_taken(text) to anon, authenticated;

comment on function public.username_taken(text) is
  'Dice si un nombre de usuario está ocupado. Solo devuelve un booleano y se puede llamar sin sesión.';
