-- ステップ学習：テーマごとの進み具合（利用者ごと）。Supabase の SQL Editor に貼り付けて実行する。
-- 何度実行しても壊れない（if not exists／create or replace／drop policy if exists）。
-- 解答の記録（public.attempts）と、その関数・方針には、さわらない。問題データも、ここに入れない。
-- 入れるのは、テーマごとに1行：クリアした日時、再挑戦のようす、定着した日時（画面の localStorage と同じ形の JSON）。

-- 容量が足りなくなったときは、解答の記録（attempts）の古い分から減らす。この表は、減らさない（docs/PRACTICE.md §11）。

-- ============ 1. テーブル ============
create table if not exists public.course_progress (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,   -- アカウントを削除すると、あわせて消える
  theme_id   text not null check (theme_id ~ '^[a-z0-9-]{1,40}$'),                           -- data/master/course.yaml のテーマの id
  data       jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 4000),
  updated_at timestamptz not null default now(),
  primary key (user_id, theme_id)
);

alter table public.course_progress enable row level security;

-- ============ 2. 権限：ログインした人（authenticated）だけ ============
revoke all on public.course_progress from anon;
revoke all on public.course_progress from authenticated;
grant select, insert, update, delete on public.course_progress to authenticated;

-- ============ 3. 行レベルセキュリティ：自分の行（user_id = 自分）だけ ============
-- 行数は、1人あたり 500 行まで（テーマは、全部で 70 前後の見込み。1行は 4 KB までなので、1人あたり最大 2 MB）。
-- 件数は、関数で数える（方針の中で、同じテーブルを直接参照すると、「infinite recursion」のエラーになるため。attempts と同じ作り）。
create or replace function public.my_course_progress_count()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) from public.course_progress where user_id = auth.uid();
$$;
revoke all on function public.my_course_progress_count() from public;
revoke all on function public.my_course_progress_count() from anon;
grant execute on function public.my_course_progress_count() to authenticated;

drop policy if exists course_progress_select on public.course_progress;
drop policy if exists course_progress_insert on public.course_progress;
drop policy if exists course_progress_update on public.course_progress;
drop policy if exists course_progress_delete on public.course_progress;
create policy course_progress_select on public.course_progress for select to authenticated using (user_id = (select auth.uid()));
create policy course_progress_delete on public.course_progress for delete to authenticated using (user_id = (select auth.uid()));
create policy course_progress_update on public.course_progress for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy course_progress_insert on public.course_progress for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (select public.my_course_progress_count()) < 500
  );
