-- 過去問演習：利用のようすの集計（読むだけ。何も変えない）。Supabase の SQL Editor に、全体を貼り付けて実行する。
-- 結果は、1行・1列（report）の JSON。セルを開いて、中身をそのままコピーすれば、渡せる。
--
-- 出すのは、合計の数だけ。利用者を区別する番号・メールアドレス・名前は、出さない。
-- 注意：ここに入るのは、ログインした人の記録だけ（ログインなしの人の記録は、その人の端末にしかない）。
--       同じ問題（一問一答は、同じ選択肢）の記録は、最新10件までに間引いているので、延べの数は、少なめに出る。
-- 「ひと続き」＝同じ人の解答で、前の解答から30分以内に続いたもののまとまり。
-- 日時は、日本時間。

with a as (
  select user_id, question_id, choice_n, mode, selected, is_correct,
         answered_at at time zone 'Asia/Tokyo' as t,
         split_part(question_id, '-', 3) as subject
  from public.attempts
),
marked as (
  select *, case when lag(t) over (partition by user_id order by t) is null
                   or t - lag(t) over (partition by user_id order by t) > interval '30 minutes' then 1 else 0 end as starts
  from a
),
s as (
  select *, sum(starts) over (partition by user_id order by t rows unbounded preceding) as sess
  from marked
),
sess as (   -- ひと続きごと
  select user_id, sess,
         count(*) as n,
         (array_agg(mode order by t))[1] as mode,
         (array_agg(is_correct order by t desc))[1] as last_ok,
         min(t) as started,
         extract(epoch from max(t) - min(t)) / 60 as minutes
  from s group by user_id, sess
),
per_user as (
  select user_id, count(*) as n, count(distinct t::date) as days, min(t)::date as first_day, max(t)::date as last_day
  from a group by user_id
),
q5 as (     -- 五肢択一・復習：問題ごと
  select question_id, count(*) as n, count(distinct user_id) as users,
         count(*) filter (where not is_correct) as wrong
  from a where mode in ('exam', 'review') and choice_n is null
  group by question_id
),
q5sel as (  -- 〃：間違えたときに選んだ選択肢
  select question_id, selected, count(*) as n
  from a where mode in ('exam', 'review') and choice_n is null and not is_correct
  group by question_id, selected
),
d as (      -- 一問一答：選択肢ごと
  select question_id, choice_n, count(*) as n, count(distinct user_id) as users,
         count(*) filter (where not is_correct) as wrong
  from a where mode = 'drill' and choice_n is not null
  group by question_id, choice_n
)
select jsonb_pretty(jsonb_build_object(
  '00_集計した日時', to_char(now() at time zone 'Asia/Tokyo', 'YYYY-MM-DD HH24:MI'),

  '01_全体', (select jsonb_build_object(
      'ログインの登録数', (select count(*) from auth.users),
      '解答の記録がある人数', count(distinct user_id),
      '記録の行数', count(*),
      '最初の日', min(t)::date, '最後の日', max(t)::date) from a),

  '02_週ごと（月曜始まり）', (select jsonb_agg(x order by x->>'週') from (
      select jsonb_build_object('週', to_char(date_trunc('week', t), 'YYYY-MM-DD'),
        '人数', count(distinct user_id), '解答', count(*),
        '五肢択一', count(*) filter (where mode = 'exam'),
        '復習', count(*) filter (where mode = 'review'),
        '一問一答', count(*) filter (where mode = 'drill')) as x
      from a group by date_trunc('week', t)) w),

  '03_初めて解いた週ごとの人数', (select jsonb_agg(x order by x->>'週') from (
      select jsonb_build_object('週', to_char(date_trunc('week', first_day), 'YYYY-MM-DD'), '人数', count(*)) as x
      from per_user group by date_trunc('week', first_day)) w),

  '04_解き方ごと', (select jsonb_agg(jsonb_build_object('解き方', mode, '人数', users, '解答', n, '正答率', acc) order by n desc) from (
      select mode, count(distinct user_id) as users, count(*) as n, round(avg(is_correct::int), 3) as acc
      from a group by mode) m),

  '05_科目×解き方', (select jsonb_agg(jsonb_build_object('科目', subject, '解き方', mode, '人数', users, '解答', n, '正答率', acc) order by subject, mode) from (
      select subject, mode, count(distinct user_id) as users, count(*) as n, round(avg(is_correct::int), 3) as acc
      from a group by subject, mode) m),

  '06_解いた日数ごとの人数', (select jsonb_agg(jsonb_build_object('日数', b, '人数', n) order by o) from (
      select case when days = 1 then '1日だけ' when days <= 3 then '2〜3日' when days <= 7 then '4〜7日' when days <= 14 then '8〜14日' else '15日以上' end as b,
             min(days) as o, count(*) as n
      from per_user group by 1) m),

  '07_1人あたりの解答数ごとの人数', (select jsonb_agg(jsonb_build_object('解答数', b, '人数', n) order by o) from (
      select case when n < 5 then '1〜4' when n < 10 then '5〜9' when n < 30 then '10〜29' when n < 100 then '30〜99' when n < 300 then '100〜299' else '300以上' end as b,
             min(n) as o, count(*) as n
      from per_user group by 1) m),

  '08_ひと続きの長さ（解き方は、最初の解答のもの）', (select jsonb_agg(jsonb_build_object('解き方', mode, '解答数', b, 'ひと続きの数', c) order by mode, o) from (
      select mode,
             case when n = 1 then '1' when n <= 4 then '2〜4' when n <= 9 then '5〜9' when n = 10 then '10' when n <= 19 then '11〜19' when n = 20 then '20' when n <= 49 then '21〜49' else '50以上' end as b,
             min(n) as o, count(*) as c
      from sess group by 1, 2) m),

  '09_ひと続きのまとめ', (select jsonb_agg(jsonb_build_object('解き方', mode, 'ひと続きの数', c, '解答数の中央値', med, '分の中央値', mins,
        '最後の解答が不正解の割合', last_wrong) order by mode) from (
      select mode, count(*) as c,
             percentile_cont(0.5) within group (order by n) as med,
             round((percentile_cont(0.5) within group (order by minutes))::numeric, 1) as mins,
             round(avg((not last_ok)::int), 3) as last_wrong
      from sess group by mode) m),

  '10_時間帯（日本時間）', (select jsonb_agg(jsonb_build_object('時', h, '解答', n) order by h) from (
      select extract(hour from t)::int as h, count(*) as n from a group by 1) m),

  '11_五肢択一：よく間違える問（解答3回以上。不正解の多い順に40問）', (select jsonb_agg(x) from (
      select jsonb_build_object('問題', q5.question_id, '解答', q5.n, '人数', q5.users, '不正解', q5.wrong,
        '不正解の割合', round(q5.wrong::numeric / q5.n, 2),
        '間違えたときの選択', (select jsonb_object_agg(selected, n) from q5sel where q5sel.question_id = q5.question_id)) as x
      from q5 where q5.n >= 3 and q5.wrong > 0
      order by q5.wrong desc, q5.wrong::numeric / q5.n desc, q5.question_id limit 40) m),

  '12_一問一答：よく間違える選択肢（解答3回以上。不正解の多い順に40肢）', (select jsonb_agg(x) from (
      select jsonb_build_object('問題', question_id, '選択肢', choice_n, '解答', n, '人数', users, '不正解', wrong,
        '不正解の割合', round(wrong::numeric / n, 2)) as x
      from d where n >= 3 and wrong > 0
      order by wrong desc, wrong::numeric / n desc, question_id, choice_n limit 40) m),

  '13_五肢択一：よく解かれている問（上位20問）', (select jsonb_agg(x) from (
      select jsonb_build_object('問題', question_id, '解答', n, '人数', users) as x
      from q5 order by users desc, n desc, question_id limit 20) m),

  '14_五肢択一：年度・回ごと', (select jsonb_agg(jsonb_build_object('回', e, '人数', users, '解答', n, '正答率', acc) order by e) from (
      select substr(question_id, 1, 7) as e, count(distinct user_id) as users, count(*) as n, round(avg(is_correct::int), 3) as acc
      from a where mode in ('exam', 'review') group by 1) m)
)) as report;
