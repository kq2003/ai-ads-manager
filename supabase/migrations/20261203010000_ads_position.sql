-- ads.position: the ad's place on the board (Ad 1, Ad 2, ...), written when the ads are inserted.
-- The 4 ads of a run are inserted in one statement and share created_at, so ordering by time
-- alone returned them in no fixed order (review finding F1). The chat refers to ads by position too.
alter table public.ads add column position smallint;

update public.ads a
   set position = n.position
  from (
    select id, row_number() over (partition by campaign_id order by created_at, id) as position
      from public.ads
  ) n
 where n.id = a.id;

alter table public.ads alter column position set not null;
alter table public.ads add constraint ads_position_positive check (position >= 1);
alter table public.ads add constraint ads_campaign_position_unique unique (campaign_id, position);
