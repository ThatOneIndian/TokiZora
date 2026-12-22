-- Temporary connection check (2026-12-20): one public row the web app reads to
-- prove it can reach the hosted project. Drop once the check has passed.
create table public.todos (
  id bigint generated always as identity primary key,
  title text not null
);

alter table public.todos enable row level security;

create policy "Anyone can read todos"
  on public.todos for select
  to anon, authenticated
  using (true);

grant select on public.todos to anon, authenticated;

insert into public.todos (title) values ('Hello from Tokizora');
