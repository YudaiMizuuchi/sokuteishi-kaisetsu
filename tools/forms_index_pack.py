"""`-forms` の章（計算・穴埋め・組合せ問題の解き方）を、科目ごとの短い索引に作り替えるための素材。
使い方: python3 tools/forms_index_pack.py <番号> <章ID>
章が決め手になっている問を、ほかの決め手の章（送り先）ごとに並べる。送り先のない問は「この章だけ」にまとめる。
出力は packs/<番号>_<章ID>.md。"""
import sys, os, re, collections
import yaml
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from srch import exams, era
from chapter_pack2 import load

def main(no, ch):
    cs = load('data/master/book_map.yaml', 'chapters')
    c = [x for x in cs if x['id'] == ch][0]
    titles = {x['id']: x['title'] for x in cs}
    qc = yaml.safe_load(open('data/master/question_chapters.yaml', encoding='utf-8'))
    s = c['subject']
    g = collections.defaultdict(list)
    for e, d in exams(s):
        for x in d['questions']:
            v = qc.get(f"{e}|{s}|{x['num']}")
            if not v or ch not in v['p']: continue
            o = [k for k in v['p'] if k != ch]
            to = o[0] if o else '（この章だけ）'
            form = (x.get('freq') or {}).get('form') or ''
            stem = re.sub(r'\s+', ' ', str(x['stem']))[:110]
            g[to].append((e, x['num'], form, stem, o[1:] + list(v['r'])))
    n = sum(len(v) for v in g.values())
    o = [f"# 素材：{ch} {c['title']}（索引に作り替える）", '',
         f"- この章が決め手になっている問は {n}問。ほかの決め手の章（送り先）ごとに並べた。「この章だけ」は、ほかの章に解説がない問。",
         '- 回数は、23回のうち、その送り先の問が出た回の数。事実と数字は、送り先の章（`chapters/`）で確かめる。', '']
    for to in sorted(g, key=lambda k: (k != '（この章だけ）', -len(g[k]))):
        kai = len({e for e, *_ in g[to]})
        o += [f"## 送り先：{to} {titles.get(to, '')}（{len(g[to])}問・{kai}回）", '']
        for e, num, form, stem, more in g[to]:
            o.append(f"- {era(e)} 問{num}［{form}］{stem}" + (f"（ほかに {'・'.join(more)}）" if more else ''))
        o.append('')
    open(f'packs/{no}_{ch}.md', 'w', encoding='utf-8').write('\n'.join(o))
    print(ch, n, {k: len(v) for k, v in g.items()})

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
