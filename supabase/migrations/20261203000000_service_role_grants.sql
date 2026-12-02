-- Table privileges for the server's key. A local `supabase start` grants these by default, but a
-- hosted project may not: without them every query from the server fails with "permission denied"
-- (found 12-02 on the cloud project). Only service_role gets them; RLS keeps the other keys out.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
