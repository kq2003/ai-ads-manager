-- ads.position: the ad's place on the board (Ad 1, Ad 2, ...), written when the ads are inserted.
-- The 4 ads of a run are inserted in one statement and share created_at, so ordering by time
-- alone returned them in no fixed order (review finding F1). The chat refers to ads by position too.
alter table public.ads add column position smallint;

update public.ads a
   set position = n.position
  from (
    -- Within one run the ads share created_at; their v1 variants were inserted right after, in
    -- parallel, so the first variant's created_at recovers the copy's order on a best-effort basis.
    select a.id,
           row_number() over (
             partition by a.campaign_id
             order by a.created_at, (select min(v.created_at) from public.ad_variants v where v.ad_id = a.id), a.id
           ) as position
      from public.ads a
  ) n
 where n.id = a.id;

alter table public.ads alter column position set not null;
alter table public.ads add constraint ads_position_positive check (position >= 1);
alter table public.ads add constraint ads_campaign_position_unique unique (campaign_id, position);

-- insert_ads_with_variants: a run's ads and their first variants in one transaction, so no ad can
-- exist without a variant (its tile would stay on "Generating…" forever, review finding F2).
-- supabase-js has no transaction API, so generation calls this with rpc(), like approve_variant.
-- p_rows: [{ "ad": { campaign_id, product_id, angle, headline, cta, position },
--            "variant": { version, headline, cta, text_mode, prompt, model, status } }, ...]
create or replace function public.insert_ads_with_variants(p_rows jsonb) returns jsonb
language plpgsql
set search_path = public
as $$
declare
  r jsonb;
  v_ad public.ads;
  v_variant public.ad_variants;
  result jsonb := '[]'::jsonb;
begin
  for r in select value from jsonb_array_elements(p_rows) loop
    insert into public.ads (campaign_id, product_id, angle, headline, cta, position)
    values ((r->'ad'->>'campaign_id')::uuid, (r->'ad'->>'product_id')::uuid, r->'ad'->>'angle',
            r->'ad'->>'headline', r->'ad'->>'cta', (r->'ad'->>'position')::smallint)
    returning * into v_ad;

    insert into public.ad_variants (ad_id, version, headline, cta, text_mode, prompt, model, status)
    values (v_ad.id, (r->'variant'->>'version')::integer, r->'variant'->>'headline', r->'variant'->>'cta',
            coalesce(r->'variant'->>'text_mode', 'code'), r->'variant'->>'prompt', r->'variant'->>'model',
            coalesce(r->'variant'->>'status', 'generating'))
    returning * into v_variant;

    result := result || jsonb_build_array(jsonb_build_object('ad', to_jsonb(v_ad), 'variant', to_jsonb(v_variant)));
  end loop;
  return result;
end;
$$;

revoke execute on function public.insert_ads_with_variants(jsonb) from public, anon, authenticated;
grant execute on function public.insert_ads_with_variants(jsonb) to service_role;
