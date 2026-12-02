-- The sidebar sorts sessions by updated_at as "last activity". A rename or a model-written title
-- isn't activity, so a title-only update keeps updated_at; anything else (a new message touches the
-- session) moves it to now(), like every other table's trigger.
create or replace function public.sessions_set_updated_at() returns trigger
language plpgsql as $$
begin
  if (new.title, new.title_set_by) is distinct from (old.title, old.title_set_by)
     and new.updated_at is not distinct from old.updated_at
     and new.brand_id = old.brand_id then
    return new;
  end if;
  new.updated_at = now();
  return new;
end;
$$;

drop trigger sessions_set_updated_at on public.sessions;
create trigger sessions_set_updated_at before update on public.sessions
  for each row execute function public.sessions_set_updated_at();
