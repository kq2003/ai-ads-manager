-- ads.scene (ad quality Q2, Kai 12-05): the scene recipe the ad copy picked for this ad (in-hand,
-- flat-lay, on-surface, worn-close-up, in-room), so regenerate and Retry make the same kind of scene.
-- Null for ads made before; the code then uses the generic Lifestyle scene line. No check
-- constraint: the recipe list lives in code (SCENE_IDS) and will change; readScene narrows it.
alter table public.ads add column scene text;

-- insert_ads_with_variants (20261203010000_ads_position.sql), now also storing ad.scene.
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
    insert into public.ads (campaign_id, product_id, angle, headline, cta, position, scene)
    values ((r->'ad'->>'campaign_id')::uuid, (r->'ad'->>'product_id')::uuid, r->'ad'->>'angle',
            r->'ad'->>'headline', r->'ad'->>'cta', (r->'ad'->>'position')::smallint, r->'ad'->>'scene')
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
