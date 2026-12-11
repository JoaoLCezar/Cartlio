-- Hosted Supabase projects no longer grant data privileges on new public tables
-- to service_role by default. The maintenance worker reads these tables directly,
-- so grant read access explicitly. Writes keep going through the existing RPCs.
grant select on table public.photos, public.upload_sessions, public.tenants to service_role;
