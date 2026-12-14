#!/usr/bin/env python3
"""Build the compact core corpus the app's reasoning path retrieves from.

Source: the offline engine built from his own library (engine/engine.sqlite).
Scope: only the instruments the curated issue lexicon points at, so the file stays small
enough to ship inside the desktop app. Nothing here is invented: every article keeps the
text, licence, source URL and gazette-verification flag it had in the engine.

Usage:  python3 scripts/build-judicial-core.py /path/to/engine.sqlite
Writes: src/lib/judicial/data/core-articles.json
"""
import json, os, re, sqlite3, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LEXICON = os.path.join(ROOT, 'src/lib/judicial/lexicon.ts')
OUT = os.path.join(ROOT, 'src/lib/judicial/data/core-articles.json')


def codes_from_lexicon():
    src = open(LEXICON, encoding='utf-8').read()
    return sorted(set(re.findall(r"'([0-9]{1,4}/[0-9]{4})'", src)))


def main(db_path):
    codes = codes_from_lexicon()
    if not codes:
        sys.exit('no codes found in lexicon.ts')
    con = sqlite3.connect(db_path)
    instruments, articles = [], []
    for key in codes:
        row = con.execute('select id,key,title,branch,number,year from instruments where key=?', (key,)).fetchone()
        if not row:
            print('missing instrument', key, file=sys.stderr)
            continue
        iid, k, title, branch, number, year = row
        instruments.append({'key': k, 'title': title or '', 'branch': branch or '', 'number': number or '', 'year': year or ''})
        for aid, num, part, text, url, verified, branch_a in con.execute(
            'select id,number,part,text,source_url,verified,branch from articles where instrument_id=? order by id', (iid,)
        ):
            if not text:
                continue
            articles.append({
                'i': aid, 'c': k, 'n': str(num or ''), 'p': part or 'body',
                'b': branch_a or branch or '', 't': text,
                'v': 1 if verified else 0, 'u': url or '',
            })
    payload = {'v': 1, 'source': 'engine.sqlite built from his library', 'codes': instruments, 'articles': articles}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(',', ':'))
    print('codes', len(instruments), 'articles', len(articles), 'bytes', os.path.getsize(OUT))


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else '/downloads/corpus/engine/engine.sqlite')
