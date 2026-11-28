"""法令の横断の章（定期自主検査・局所排気装置・一般健康診断・じん肺法・測定の方法）を、規則ごとの章へ送る短い索引に作り替えるための素材。
使い方: python3 tools/law_index_pack.py <番号> <章ID>
章の論点ごとに、名前、科目全体で出た回数、最も多く出た「毎回出る問」の章（law_reassign.py の BUNDLES）を並べる。送り先の章ごとにまとめる。
出力は packs/<番号>_<章ID>.md。"""
import sys, os, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import law_pack as L
from law_reassign import BUNDLES
from srch import chids, kai
from point_inspect import pts
from chapter_pack2 import load

def main(no, ch):
    c = [x for x in load('data/master/book_map.yaml', 'chapters') if x['id'] == ch][0]
    titles = {x['id']: x['title'] for x in load('data/master/book_map.yaml', 'chapters')}
    here = {b: L.tally(L.bundle(pat))[0] for b, pat in BUNDLES}
    g = collections.defaultdict(list)
    ids = set(chids(ch)) | {i for i, x in pts.items() if x.get('theme') in (c.get('themes') or []) and x.get('subject') == 'hourei' and not x.get('merged_into') and i.startswith('pt-')}
    for p in sorted(ids):
        sc = sorted(((len(here[b].get(p, ())), b) for b, _ in BUNDLES), reverse=True)
        to = sc[0][1] if sc[0][0] else '（どの規則の問にも出ない）'
        g[to].append((len(kai(p)), sc[0][0], p))
    o = [f"# 素材：{ch} {c['title']}（索引に作り替える）", '',
         '- 論点を、最も多く出た「毎回出る問」の章（送り先）ごとに並べた。回数は、科目全体で出た回（23回のうち）／その問に出た回。',
         '- 名前は、誤りの形のまま残っていることがある。事実は、送り先の章（`chapters/`）と `law/` で確かめる。', '']
    for to in sorted(g, key=lambda k: -sum(x[0] for x in g[k])):
        o += [f"## 送り先：{to} {titles.get(to, '')}（{len(g[to])}件）", '']
        o += [f"- {pts[p]['name']}（{p}。全体 {n}回／その問 {m}回）" for n, m, p in sorted(g[to], reverse=True)]
        o.append('')
    open(f'packs/{no}_{ch}.md', 'w', encoding='utf-8').write('\n'.join(o))
    print(ch, {k: len(v) for k, v in g.items()})

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
