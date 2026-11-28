begin;

create table public.analyses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  model_version text not null check (model_version in ('v3', 'v4')),
  checkpoint_epoch smallint not null check (checkpoint_epoch >= 0),
  predicted_shot text not null check (predicted_shot in (
    'Cover Drive', 'Defensive', 'Down The Wicket', 'Flick', 'Hook', 'Late Cut',
    'Lofted Legside', 'Lofted Offside', 'Pull', 'Reverse Sweep', 'Scoop',
    'Square Cut', 'Straight Drive', 'Sweep', 'Upper Cut'
  )),
  model_score double precision not null check (model_score between 0 and 1),
  requested_frame_count smallint,
  valid_crop_count smallint,
  created_at timestamptz not null default now(),
  constraint analyses_crop_counts check (
    (requested_frame_count is null and valid_crop_count is null)
    or (model_version = 'v4' and requested_frame_count is not null and valid_crop_count is not null
        and requested_frame_count between 1 and 15 and valid_crop_count between 1 and requested_frame_count)
  )
);

create index analyses_owner_created_idx on public.analyses (user_id, created_at desc);
alter table public.analyses enable row level security;
revoke all on table public.analyses from public, anon, authenticated;
grant select, delete on table public.analyses to authenticated;
grant insert (model_version, checkpoint_epoch, predicted_shot, model_score, requested_frame_count, valid_crop_count)
  on table public.analyses to authenticated;

create policy analyses_select_own on public.analyses for select to authenticated
  using ((select auth.uid()) = user_id);
create policy analyses_insert_own on public.analyses for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy analyses_delete_own on public.analyses for delete to authenticated
  using ((select auth.uid()) = user_id);

commit;
