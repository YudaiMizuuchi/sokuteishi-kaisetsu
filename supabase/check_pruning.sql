-- 過去問演習：記録の間引きが働いているかを確かめる（読むだけ。何も変えない）。Supabase の SQL Editor に貼り付けて実行する。
-- 画面は、同じ問題（一問一答は、同じ選択肢）の記録を、最新10件までに間引く（解答のたび・ページを開いたとき）。
--
-- 1. 10件を超えている問題・選択肢（全利用者）。間引きが働いていれば、0行。
--    行が出ても、その利用者が、次に演習のページを開いたときに消える（2026年11月28日の版から）。何日も残るなら、不具合。
select user_id, question_id, choice_n, (mode = 'drill') as is_drill, count(*) as n, min(answered_at) as oldest, max(answered_at) as newest
from public.attempts
group by user_id, question_id, choice_n, (mode = 'drill')
having count(*) > 10
order by n desc
limit 50;

-- 2. 利用者ごとの行数（多い順）。上限は、1人 20 万行。
select user_id, count(*) as n_rows, count(distinct question_id) as n_questions, max(answered_at) as last_answered
from public.attempts
group by user_id
order by n_rows desc
limit 20;
