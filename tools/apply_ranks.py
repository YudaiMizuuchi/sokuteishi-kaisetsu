#!/usr/bin/env python3
"""参考書の章（book/・book_src/）の S・A・B・C を、回数と data/master/ranks.yaml の topic の境目から付け直す。
使い方: python3 tools/apply_ranks.py          付け直して書き込み、変わった話題の数を科目ごとに出す
        python3 tools/apply_ranks.py --check  書き込まない。ずれがあれば終了コード1
見る場所は2つ：要点の表の行「| 話題 | 8 | A |」と、本文の「8回・A」。まだ出ていない話題は「| 0 | 新 |」と書く。"""
import collections, glob, os, re, sys
import yaml

T = {s: v['topic'] for s, v in yaml.safe_load(open('data/master/ranks.yaml', encoding='utf-8'))['thresholds'].items()}
ROW = re.compile(r'^(\|(?:[^|\n]*\|)+ )(\d+)((?:回)? \| )(\**)([SABCD新])(\** \|)$', re.M)
INLINE = re.compile(r'(\d+)(回・\**)([SABC])(?![A-Za-z0-9])')


def rank(n, t):
    return 'S' if n >= t[0] else 'A' if n >= t[1] else 'B' if n >= t[2] else 'C' if n else '新'


def convert(text, t, log=None):
    def row(m):
        r = rank(int(m[2]), t)
        if log is not None and r != m[5]: log.append((m[1].strip('| ').strip('　'), int(m[2]), m[5], r))
        return m[1] + m[2] + m[3] + m[4] + r + m[6]
    return INLINE.sub(lambda m: m[1] + m[2] + rank(int(m[1]), t), ROW.sub(row, text))


def main():
    check = '--check' in sys.argv
    moved = collections.defaultdict(list); off = []
    for f in sorted(glob.glob('book/bk-*.md') + glob.glob('book_src/bk-*.md')):
        s = os.path.basename(f).split('-')[1]
        if s not in T: continue
        text = open(f, encoding='utf-8').read(); log = []
        new = convert(text, T[s], log)
        if new == text: continue
        off.append(f)
        if f.startswith('book/'): moved[s] += [(os.path.basename(f)[:-3],) + x for x in log]
        if not check: open(f, 'w', encoding='utf-8').write(new)
    for s, rows in moved.items():
        print(f'{s}：ランクが変わる話題 {len(rows)}')
        for c, name, n, a, b in rows: print(f'  {c}｜{name}｜{n}回｜{a} → {b}')
    print(f'{"回数とランクが合わない" if check else "付け直した"}ファイル：{len(off)}')
    sys.exit(1 if check and off else 0)


if __name__ == '__main__':
    main()
