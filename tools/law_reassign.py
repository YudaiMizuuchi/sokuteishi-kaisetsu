"""法令の章を「規則1つを1章」にまとめたあと、章の論点（book_map.yaml の points）を、その論点が最も多く出た「毎回出る問」の章へ移す。
使い方（リポジトリのルートで）:
    python3 tools/law_reassign.py <章ID> [<章ID> …] [--apply]
- 指定した章の points の論点ごとに、下の BUNDLES（問の文の正規表現 → 章）で、出た回の数を数え、最も多い章へ移す。
  同数のとき・どの問にも出ないときは、動かさない（一覧に出す）。移す先が themes の章（points がない）なら、points を作って足す。
- --apply を付けないと、移す先の一覧だけを出す。book_map.yaml は、行の書き換えだけで直す（並びは変えない）。
"""
import sys, os, re, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import law_pack as L
from point_inspect import pts, root

BUNDLES = [
    ('bk-hourei-th15', r'衛生管理体制'),
    ('bk-hourei-th07', r'労働安全衛生規則に基づく.*健康診断'),
    ('bk-hourei-th09', r'教育'),
    ('bk-hourei-th02', r'作業主任者'),
    ('bk-hourei-tp07', r'厚生労働大臣(が定める|の)規格|型式検定|呼吸用保護具に関する'),
    ('bk-hourei-th03', r'定期に(行うべき)?作業環境測定を行うべき|作業環境測定を行うべき屋内作業場に係る|定期に行うべき作業環境測定の頻度|ふく射熱を測定する必要|^(法令に基づいて行う)?作業環境測定(等)?に関する|^法令に基づく作業環境測定等に関する'),
    ('bk-hourei-th04', r'作業環境測定士に関する'),
    ('bk-hourei-th05', r'^作業環境測定基準(に関する|に従って行う)|個人サンプリング法'),
    ('bk-hourei-th06', r'作業環境評価基準に関する'),
    ('bk-hourei-th13', r'特定化学物質障害予防規則に関する|特定化学物質の区分|特定化学物質に関する|製造に際し'),
    ('bk-hourei-th12', r'有機溶剤中毒予防規則|有機溶剤等の区分|有機溶剤等に該当'),
    ('bk-hourei-th17', r'電離放射線障害防止規則'),
    ('bk-hourei-th14', r'粉じん障害防止規則'),
    ('bk-hourei-th01', r'事務所衛生基準規則'),
    ('bk-hourei-th16', r'酸素欠乏'),
    ('bk-hourei-tp06', r'鉛中毒予防規則'),
    ('bk-hourei-tp08', r'石綿障害予防規則'),
    ('bk-hourei-tp03', r'労働安全衛生規則の衛生基準|^労働安全衛生規則に関する'),
    ('bk-hourei-th08', r'化学物質管理'),
]

def main():
    a = [v for v in sys.argv[1:] if v != '--apply']; apply = '--apply' in sys.argv
    here = {ch: L.tally(L.bundle(pat))[0] for ch, pat in BUNDLES}
    p = 'data/master/book_map.yaml'; lines = open(p, encoding='utf-8').read().split('\n')
    # 章ごとの points の行の位置
    pos = {}; cur = None; inpts = False
    for i, l in enumerate(lines):
        m = re.match(r'- id: (\S+)', l)
        if m: cur = m.group(1); inpts = False; pos.setdefault(cur, {'pts': {}, 'head': None, 'last': None, 'status': None}); continue
        if cur and re.match(r'  status:', l): pos[cur]['status'] = i
        if cur and re.match(r'  points:\s*$', l): inpts = True; pos[cur]['head'] = i; pos[cur]['last'] = i; continue
        if cur and inpts:
            m = re.match(r'  - (\S+)\s*$', l)
            if m: pos[cur]['pts'][m.group(1)] = i; pos[cur]['last'] = i
            else: inpts = False
    moves = []
    for ch in a:
        for pid in list(pos[ch]['pts']):
            r = root(pid) if pid in pts else pid
            sc = sorted(((len(here[c].get(r, ())), c) for c, _ in BUNDLES), reverse=True)
            best = sc[0]; name = pts[pid]['name'][:44] if pid in pts else '?'
            if best[0] == 0 or (len(sc) > 1 and sc[1][0] == best[0] and ch in (sc[0][1], sc[1][1])) or best[1] == ch:
                print(f"  そのまま\t{ch}\t{pid}\t{best[0]}回 {best[1] if best[0] else '-'}\t{name}"); continue
            if len(sc) > 1 and sc[1][0] == best[0]:
                print(f"  同数（動かさない）\t{ch}\t{pid}\t{best[0]}回 {best[1]}／{sc[1][1]}\t{name}"); continue
            print(f"  移す\t{ch} → {best[1]}\t{pid}\t{best[0]}回\t{name}"); moves.append((ch, best[1], pid))
    if apply and moves:
        dele = set(); add = collections.defaultdict(list); newhead = {}
        for ch, to, pid in moves:
            dele.add(pos[ch]['pts'][pid])
            if pid in pos[to]['pts']: continue
            if pos[to]['last'] is None:  # points のない章（themes の章）：status の前に points を作る
                k = pos[to]['status'] - 1
                if not newhead.get(to): add[k].append('  points:'); newhead[to] = True
                add[k].append(f'  - {pid}')
            else: add[pos[to]['last']].append(f'  - {pid}')
        out = []
        for i, l in enumerate(lines):
            if i not in dele: out.append(l)
            out += add.get(i, [])
        open(p, 'w', encoding='utf-8').write('\n'.join(out))
    print(f"移す {len(moves)}件" + ('（書き込んだ）' if apply and moves else ''))

if __name__ == '__main__':
    main()
