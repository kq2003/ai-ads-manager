-- Claims (gap PR F): one generation per campaign, one regenerate or retry per ad, one research per
-- store at a time, across every server process. A run takes its row with one conditional update
-- (set the column only if it is null or older than the stuck limit), so of two requests only one
-- gets the row back; it clears the column when it ends. A claim older than the limit counts as
-- abandoned (a run that died), so it can never block for good.
alter table public.campaigns add column generating_since timestamptz;
alter table public.ads add column generating_since timestamptz;
alter table public.brands add column researching_since timestamptz;
