-- Undo 1044 (the hand-picked connector users are forgotten; managers keep access).
drop function public.set_mcp_member(uuid, uuid, boolean);
drop table public.mcp_members;
