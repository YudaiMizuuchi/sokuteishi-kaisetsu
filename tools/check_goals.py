#!/usr/bin/env python3
"""得点の目安と、正答の選択肢の回数の食い違いを一覧にする（全科目）。

  python3 tools/check_goals.py          一覧を出す（止めない。1問ずつ読んで、直すか決める）

- 回数が多いのに目安が低い：正答の記述が3回以上出ているのに「落としてよい」、B の下限以上なのに「余裕があれば」以下
  → 章の表に話題の行がない（mondai_goals.csv の「行なし」）か、行の回数の数え漏れを疑う
- 回数が少ないのに目安が高い：正答の記述がこの回だけなのに「必ず取る」
  → よく出る話題の中の新しい記述なら正しい。決め手の話題の選び違いを疑う
"""
import csv, yaml
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
R = yaml.safe_load((ROOT / 'data/master/ranks.yaml').read_text(encoding='utf-8'))
LABEL = {c: g['label'] for g in R['goals'] for c in g['codes']}
NAME = {'ippan': '労働衛生一般', 'hourei': '関係法令', 'design': 'デザイン', 'bunseki': '分析概論',
        'yuki': '有機溶剤', 'tokka': '特定化学物質', 'kinzoku': '金属類', 'funjin': '鉱物性粉じん'}

def goal(subject, cls, n):
    if cls == '行なし': return 'D'
    s, a, b = R['thresholds'][subject]['topic']
    code = 'S' if n >= a else 'B' if n >= b else 'C'
    return {'S': 'B', 'B': 'C', 'C': 'D'}[code] if cls == '周辺' else code

low, high, skip_none = [], [], []
cache = {}
for r in csv.DictReader(open(ROOT / 'data/master/mondai_goals.csv', encoding='utf-8-sig')):
    e, s, q = r['回'], r['科目'], int(r['問'])
    if (e, s) not in cache:
        d = yaml.safe_load((ROOT / f'data/exams/{e}/{s}.yaml').read_text(encoding='utf-8'))
        cache[e, s] = {x['num']: x for x in (d['questions'] if isinstance(d, dict) else d)}
    x = cache[e, s][q]; f = x.get('freq') or {}
    a = x.get('answer'); a = a[0] if isinstance(a, list) else a
    if f.get('kind') != 'choice' or not isinstance(a, int): continue
    c = f['counts'][a - 1]
    g = goal(s, r['決め手の分類'], int(r['決め手の話題の回数'] or 0))
    line = f"{e} {NAME[s]} 問{q}｜記述 {c}回・話題 {r['決め手の話題の回数'] or '－'}回（{r['決め手の分類']}）｜{LABEL[g]}｜{str(x['choices'][a - 1])[:48]}"
    b = R['thresholds'][s]['topic'][2]
    if (g == 'D' and c >= 3) or (g == 'C' and c >= b): low.append(line)
    elif LABEL[g] == LABEL['S'] and c <= 1: high.append(line)
print(f'■ 正答の記述の回数が多いのに、目安が低い：{len(low)}問'); print(*low, sep='\n')
print(f'\n■ 正答の記述はこの回だけなのに、「{LABEL["S"]}」：{len(high)}問'); print(*high, sep='\n')
