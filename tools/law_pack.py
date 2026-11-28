"""法令の章の書き直し用パック（2026-11-28〜。規則ごとの体系で、軽い形に書き直す）。
表の行は、論点のランクではなく、「その規則から毎回出る問」で決める（BOOK_PLAN.md の 7）。

使い方（リポジトリのルートで）:
    python3 tools/law_pack.py <番号> <章ID> '<問の文の正規表現>' ['<正規表現2>' …] [--min 3] [--group '名前=論点名の正規表現'] [--q 4] [--choices]
    例) python3 tools/law_pack.py lw01 bk-hourei-th12 '^有機溶剤中毒予防規則(等)?に関する' '有機溶剤等の区分|有機溶剤等に該当|有機溶剤を次に示す重量'
- 正規表現ごとに「毎回出る問」の束を作り、束ごとに、選択肢の論点を「その問に出た回の数」で数える。
- 表に入れる論点＝その問に --min 回以上出た論点（足りなければ2回以上を、多い順に3つまで）。
  回数・ランクは「23回のうち、その問にその論点が出た回の数」（法令の論点には、規則をまたいで混ざったものがあるため）。
  選択肢も、その問の束に出たものだけを並べる。参考に、科目全体で出た回の数を添える。
- --group は、論点名が正規表現に合う論点を1行にまとめる（物質の区分など）。回数は、まとめた論点の出た回の和集合。
  1つの論点は、先に書いた --group の行にだけ入る。
- --choices を付けると、まとめた行の論点ごとに、選択肢の文も並べる（話題でまとめたとき）。
- 組合せ・該当するもの選びの問（論点が問題単位のもの）は、選択肢の文を畳んで並べ、正答になった回数を添える。
- 束ごとに、正答の内訳（正答の選択肢の論点と、その回数）を付ける。
- 章の論点（chids）で、表に入らないものは「表に入れない論点」（名前と回数だけ）。
出力は packs/<番号>_<章ID>.md。標準エラーに、表の行（話題｜論点｜回数｜ランク｜この問での回数）を出す。
"""
import sys, os, re, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from srch import chids, kai, era, exams, full
from point_inspect import pts, root
from chapter_pack2 import TH, N, JP, rk, load, qrefs


def choices(s, pid, keys):
    """論点の選択肢のうち、この問の束に出たものだけを、同じ文で畳む → [(正誤, 文, 回数, 例の参照)]"""
    g = collections.OrderedDict()
    for e, d in exams(s):
        for x in d['questions']:
            if (e, str(x['num'])) not in keys: continue
            fr = x.get('freq') or {}
            if fr.get('kind') == 'choice' and fr.get('points'):
                for i, c in enumerate(x.get('choices') or [], 1):
                    if root(fr['points'][i - 1]) == pid:
                        k = ((fr.get('truths') or '?????')[i - 1], re.sub(r'\s+', '', str(c)))
                        g.setdefault(k, [str(c), []])[1].append(f"{e}|{s}|{x['num']}")
    return [(k[0], v[0], len(v[1]), v[1][-1]) for k, v in g.items()]

S = 'hourei'
QP = {m: root(i) for i, p in pts.items() if i.startswith('qp-hourei') for m in p.get('members') or []}


def bundle(pat):
    """問の文が pat に合う問 → [(回, 問番号, 問)]"""
    return [(e, x['num'], x) for e, d in exams(S) for x in d['questions'] if re.search(pat, str(x['stem']))]


def tally(qs):
    here = collections.defaultdict(set); ans = collections.Counter()
    for e, n, x in qs:
        fr = x.get('freq') or {}
        if fr.get('kind') == 'choice' and fr.get('points'):
            for i, p in enumerate(fr['points'], 1):
                here[root(p)].add(e)
            a = x.get('answer')
            if isinstance(a, int): ans[root(fr['points'][a - 1])] += 1
        else:
            k = QP.get(f"{e}|{n}|0", 'Q:' + str(fr.get('kind')))
            here[k].add(e); ans[k] += 1
    return here, ans


def combos(qs):
    """選択肢ごとの問（組合せ・該当するもの選び）の選択肢を、同じ文で畳む → [(文, 回数, 正答になった回数, 例の参照)]"""
    g = collections.OrderedDict()
    for e, n, x in qs:
        fr = x.get('freq') or {}
        if fr.get('kind') == 'choice' and fr.get('points'): continue
        for i, c in enumerate(x.get('choices') or [], 1):
            k = re.sub(r'\s+', '', str(c))
            v = g.setdefault(k, [str(c).strip(), 0, 0, ''])
            v[1] += 1; v[3] = f"{e}|{S}|{n}"
            if x.get('answer') == i: v[2] += 1
    return sorted([tuple(v) for v in g.values()], key=lambda v: (-v[2], -v[1]))


def name(p):
    return pts[p]['name'] if p in pts else ('問題単位（計算・穴埋め・組合せ）' if p.startswith('Q:') else p)


def mk(no, ch, pats, mn=3, groups=(), nq=4, choices_in_groups=False):
    chs = load('data/master/book_map.yaml', 'chapters')
    c = [x for x in chs if x['id'] == ch][0]
    o = [f"# 素材：{ch} {c['title']}（法令の章の書き直し）", '',
         f"- 科目：{JP[S]}（{N[S]}回）　ランクの境目（S／A／B）：{TH[S][0]}回以上／{TH[S][1]}回以上／{TH[S][2]}回以上",
         '- **表の行は、論点のランクではなく、この規則から毎回出る問で決めた**（その問に3回以上出た論点）。**回数・ランクは、23回のうち、その問にその論点が出た回の数**で付けた（章の表には、この数字を使う）。選択肢も、その問に出たものだけ。', '']
    allinc = []; err = []
    for pat in pats:
        qs = bundle(pat)
        rounds = sorted({e for e, _, _ in qs})
        here, ans = tally(qs)
        keys = {(e, str(n)) for e, n, _ in qs}
        nums = collections.Counter(str(n) for _, n, _ in qs)
        o += [f"## 毎回出る問：`{pat}`（{len(rounds)}／{N[S]}回。問番号 " + '、'.join(f'問{k}×{v}' for k, v in nums.most_common()) + '）', '']
        gmap = {}
        for g in groups:
            gname, gre = g.split('=', 1)
            taken = {q for m in gmap.values() for q in m}  # 先に書いた --group が優先（1つの論点は1行だけ）
            mem = [p for p in here if not p.startswith('Q:') and p not in taken and re.search(gre, name(p))]
            if mem: gmap[gname] = mem
        grouped = {p for m in gmap.values() for p in m}
        cand = sorted([p for p in here if p not in grouped], key=lambda p: -len(here[p]))
        inc = [p for p in cand if len(here[p]) >= mn]
        if len(inc) < 3: inc += [p for p in cand if p not in inc and len(here[p]) >= 2][:3 - len(inc)]
        rows = []
        for gname, mem in gmap.items():
            u = set(); h = set()
            for p in mem: u |= set(kai(p)); h |= here[p]
            if len(h) >= 2: rows.append((f"{gname}（まとめた行）", ','.join(mem), len(h), rk(S, len(h)), len(u)))
        for p in inc:
            n = len(here[p])
            rows.append((name(p), p, n, rk(S, n), len(kai(p)) if p in pts else n))
        rows.sort(key=lambda r: -r[2])
        o += ['### 表に入れる論点', '', '| 話題 | 論点 | 回数（この問に出た回） | ランク | 参考：科目全体で出た回 |', '|---|---|---|---|---|']
        o += [f"| {a} | {b} | {n} | {r} | {h} |" for a, b, n, r, h in rows]
        o += ['', '### 正答の内訳（この問の正答になった選択肢の論点。多い順）', '']
        o += [f"- {name(p)}（{p}）：{v}回" for p, v in ans.most_common()]
        o += ['', '### 各論点の選択肢（同じ文は畳んである。×n は、その文が出た回数。参照は、例の1つ）', '']
        for a, b, n, r, h in rows:
            if ',' in b:
                o.append(f"- **{a}**　〔この問に {n}回・{r}。科目全体では {h}回〕。まとめた論点（物質ごとの行は作らない）：")
                for p in sorted(b.split(','), key=lambda p: -len(here[p])):
                    o.append(f"    - {p}　{name(p)}（この問に {len(here[p])}回）")
                    if not choices_in_groups: continue
                    for tf, tx, k, ref in sorted(choices(S, p, keys), key=lambda x: (x[0] != '正', -x[2])):
                        o.append(f"        - {'正しい形' if tf == '正' else '誤りの形' if tf == '誤' else tf}×{k}（{ref}）：{tx}")
                continue
            for p in b.split(','):
                if p not in pts:
                    o.append(f"- **{p}**　問題単位の問（{h}回）。全文は、下の付録")
                    continue
                cs = choices(S, p, keys)
                o.append(f"- **{p}**　{name(p)}　〔この問に {len(here[p])}回・{rk(S, len(here[p]))}。科目全体では {len(kai(p))}回〕")
                if cs: o.append(f"    - （正しい形 {sum(k for tf, _, k, _ in cs if tf == '正')}件、誤りの形 {sum(k for tf, _, k, _ in cs if tf == '誤')}件）")
                for tf, tx, k, ref in sorted(cs, key=lambda x: (x[0] != '正', -x[2])):
                    o.append(f"    - {'正しい形' if tf == '正' else '誤りの形' if tf == '誤' else tf}×{k}（{ref}）：{tx}")
                if not cs:
                    o.append('    - 問題単位の論点。問：' + '、'.join(f"{e}|{S}|{m}" for e, m in qrefs(S, p)[-6:]))
        cb = combos(qs)
        if cb:
            o += ['', f"### 問題単位の問の選択肢（同じ文は畳んである。{len(cb)}件。×n は出た回数、★は正答になった回数（問の文が「誤っているもの」なら誤りの組合せ））", '']
            o += [f"- ×{k}{'　★' + str(a) if a else ''}（{ref}）：{tx}" for tx, k, a, ref in cb]
        rest = [p for p in cand if p not in inc and p in pts]
        o += ['', f"### この問に出たが、表に入れない論点（{len(rest)}件。名前と、この問に出た回数だけ。行にしない）", '']
        o += [f"- {name(p)}（{len(here[p])}回）" for p in rest]
        o += ['', f"### 付録　この問の最近の{nq}回（全選択肢。正誤・論点つき。例題の候補）", '']
        for e, n, x in sorted(qs, key=lambda t: t[0], reverse=True)[:nq]:
            o += [f"**{e}|{S}|{n}**（{era(e)} 問{n}）", '```', full(S, e, n), '```', '']
        allinc += [b for _, b, _, _, _ in rows]
        err += [f"  [{pat[:24]}] {a[:36]}\t{b}\t{n}\t{r}\tこの問{h}" for a, b, n, r, h in rows]
    used = {p for b in allinc for p in b.split(',')}
    ex = sorted([p for p in chids(ch) if p not in used], key=lambda p: -len(kai(p)))
    o += ['', f"## この章に付いている論点で、表に入れないもの（{len(ex)}件。名前と回数だけ。ほかの章との分担を書くときの参考）", '']
    o += [f"- {name(p)}（{len(kai(p))}回）" for p in ex]
    out = '\n'.join(o)
    open(f'packs/{no}_{ch}.md', 'w', encoding='utf-8').write(out)
    sys.stderr.write(f"{ch}\t{len(out)}字\n" + '\n'.join(err) + '\n')
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    def opt(k, d=None):
        return a[a.index(k) + 1] if k in a else d
    groups = [a[i + 1] for i, v in enumerate(a) if v == '--group']
    flags = {'--min', '--group', '--q'}
    cig = '--choices' in a; a[:] = [v for v in a if v != '--choices']
    pos = [v for i, v in enumerate(a) if v not in flags and (i == 0 or a[i - 1] not in flags)]
    mk(pos[0], pos[1], pos[2:], mn=int(opt('--min', 3)), groups=groups, nq=int(opt('--q', 4)), choices_in_groups=cig)
