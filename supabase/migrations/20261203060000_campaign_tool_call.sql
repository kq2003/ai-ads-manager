-- The campaign card's tool call (gap PR J, PR B review #4): a campaign saved from a card remembers
-- that card's tool call id, so saving the same card again returns it instead of a second campaign.
alter table public.campaigns add column tool_call_id text;
create unique index campaigns_session_tool_call_key on public.campaigns (session_id, tool_call_id);
