-- Las reacciones a historias insertan un aviso de tipo 'story_reaction', pero
-- ese valor no estaba en la restricción de notifications: el disparador fallaba
-- y la reacción completa se rechazaba. Se añade el tipo sin quitar los demás.
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'follow', 'like', 'comment', 'message', 'group_message', 'group_added',
    'group_call', 'channel_post', 'direct_call', 'story_reaction'
  ));
