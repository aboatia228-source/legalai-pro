#!/usr/bin/env python3
"""Package the offline engine's corpus for the app's assistant.

Emits one gzipped JSON the desktop build carries:
  instruments  every law/decree with its key, title and branch
  documents    every article, defence, memo, pleading and contract with the citation the
               assistant must show when it uses it

Nothing is rewritten: text, source URL and the gazette-verification flag come straight from
engine.sqlite, which was built from his own library.

Usage: python3 scripts/build-assistant-corpus.py [engine.sqlite] [out.json.gz]
"""
import gzip, json, os, sqlite3, sys, unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, 'src/lib/judicial/data/assistant-corpus.json.gz')

ARABIC = '٠١٢٣٤٥٦٧٨٩'


def tidy(text):
    # NFKC turns the presentation-form Arabic old .doc files carry back into normal letters; that is
    # most of the extraction noise in the library. Nothing else is guessed at or rewritten.
    return unicodedata.normalize('NFKC', text or '').replace('\u200e', '').replace('\u200f', '')


def ar(n):
    return str(n).translate(str.maketrans('0123456789', ARABIC))


def load_instrument_overrides():
    path = os.path.join(ROOT, 'src/lib/judicial/data/instrument-overrides.json')
    if not os.path.exists(path):
        return {}
    with open(path, encoding='utf-8') as fh:
        return json.load(fh).get('instruments', {})


def load_overrides():
    path = os.path.join(ROOT, 'src/lib/judicial/data/branch-overrides.json')
    if not os.path.exists(path):
        return {}
    with open(path, encoding='utf-8') as fh:
        return json.load(fh).get('branches', {})


def main(db='/downloads/corpus/engine/engine.sqlite', out=OUT):
    con = sqlite3.connect(db)
    overrides = load_overrides()
    instrument_fixes = load_instrument_overrides()
    instruments = []
    titles = {}
    for iid, key, title, branch, number, year in con.execute(
        'select id,key,title,branch,number,year from instruments order by id'
    ):
        fix = instrument_fixes.get(key, {})
        title = fix.get('title') or title
        titles[iid] = (key, title or key)
        branch = fix.get('branch') or overrides.get(key, branch) or 'unclassified'
        entry = {'id': iid, 'key': key, 'title': title or key, 'branch': branch,
                 'number': number or '', 'year': year or ''}
        if 'inForce' in fix:
            entry['inForce'] = bool(fix['inForce'])
        if fix.get('commencement'):
            entry['commencement'] = fix['commencement']
        if fix.get('commencementSource'):
            entry['commencementSource'] = fix['commencementSource']
        instruments.append(entry)

    documents = []
    for aid, iid, num, text, url, verified, branch in con.execute(
        'select id,instrument_id,number,text,source_url,verified,branch from articles'
    ):
        if not text:
            continue
        key, title = titles.get(iid, ('', ''))
        doc = {
            'id': f'a{aid}', 'kind': 'article', 'law': key, 'lawTitle': title,
            'number': str(num or ''),
            'branch': instrument_fixes.get(key, {}).get('branch') or overrides.get(key, branch) or '',
            'citation': f'المادة {ar(num)} من {title} (قانون {key})' if key else f'المادة {ar(num)}',
            'verified': bool(verified), 'source': url or '', 'text': tidy(text),
        }
        law_fix = instrument_fixes.get(key, {})
        if 'inForce' in law_fix:
            doc['inForce'] = bool(law_fix['inForce'])
        if law_fix.get('commencement'):
            doc['commencement'] = law_fix['commencement']
        documents.append(doc)

    for lid, kind, title, branch, path, text, citations, placeholders, statute_like in con.execute(
        'select id,kind,title,branch,path,text,citations,placeholders,statute_like from library'
    ):
        if not text:
            continue
        documents.append({
            'id': f'l{lid}', 'kind': kind, 'law': '', 'lawTitle': title or '',
            'number': '', 'branch': branch or '', 'citation': title or '',
            'verified': False, 'source': path or '', 'text': tidy(text),
            'statuteLike': int(statute_like or 0),
        })

    payload = {'v': 1, 'source': 'engine.sqlite built from his library', 'instruments': instruments, 'documents': documents}
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with gzip.open(out, 'wt', encoding='utf-8', compresslevel=6) as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(',', ':'))
    print('instruments', len(instruments), 'documents', len(documents), 'bytes', os.path.getsize(out))


if __name__ == '__main__':
    main(*sys.argv[1:])
