-- These three functions only run as triggers. Signed-in and anonymous API callers never need them,
-- and Postgres does not check EXECUTE when a trigger fires.
revoke execute on function public.calendar_members_cleanup_settings() from public, anon, authenticated;
revoke execute on function public.calendar_members_guard() from public, anon, authenticated;
revoke execute on function public.enforce_subscription_calendar_read_only() from public, anon, authenticated;
