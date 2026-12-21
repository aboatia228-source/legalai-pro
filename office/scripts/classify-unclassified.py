#!/usr/bin/env python3
"""Classify the decrees that carry no branch, from their own words.

The 2,026 instruments marked 'unclassified' are mostly old decrees and amendments. Their titles and
first articles usually name the field plainly (عقوبات، ضرائب، عمال، أحوال شخصية، شركات، عقار).
This scores each one against the same branch vocabulary the retriever uses and writes an override
file only where the evidence is clear; anything ambiguous stays unclassified rather than guessed.

Output: src/lib/judicial/data/branch-overrides.json
"""
import json, os, re, sqlite3, sys, unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, 'src/lib/judicial/data/branch-overrides.json')

BRANCH_WORDS = {
    'criminal': ['عقوبات', 'جريمه', 'جنايه', 'جنحه', 'مخدرات', 'سلاح', 'قتل', 'سرقه', 'تزوير', 'رشوه', 'تهديد', 'حبس', 'غرامه', 'نيابه', 'متهم'],
    'civil': ['مدني', 'التزام', 'عقد', 'تعويض', 'فسخ', 'ملكيه', 'اثبات', 'رهن', 'كفاله', 'دين', 'مسئوليه'],
    'property': ['عقار', 'ايجار', 'شهر عقاري', 'تملك', 'اراضي', 'شفعه', 'حيازه', 'منفعه', 'بناء'],
    'labour': ['عمل', 'عامل', 'عمال', 'اجور', 'اجر', 'نقابه', 'تامين اجتماعي', 'معاش', 'خدمه'],
    'personal_status': ['احوال شخصيه', 'زواج', 'طلاق', 'نفقه', 'حضانه', 'ميراث', 'وصيه', 'مهور', 'نسب', 'خلع', 'عده'],
    'companies_commercial': ['شركه', 'شركات', 'تجاري', 'تجاره', 'بنك', 'شيك', 'افلاس', 'علامه تجاريه', 'بورصه'],
    'administrative': ['ضريبه', 'ضرائب', 'رسوم', 'موظف', 'اداري', 'وزاره', 'محافظ', 'هيئه', 'قرار اداري', 'جامعه', 'بلديه', 'تامينات', 'انتخاب', 'دستور'],
}


def norm(text):
    text = unicodedata.normalize('NFKC', text or '')
    text = text.translate(str.maketrans('٠١٢٣٤٥٦٧٨٩', '0123456789'))
    for a, b in (('أ', 'ا'), ('إ', 'ا'), ('آ', 'ا'), ('ى', 'ي'), ('ة', 'ه'), ('ـ', '')):
        text = text.replace(a, b)
    return re.sub(r'\s+', ' ', text)


def main(db='/downloads/corpus/engine/engine.sqlite', out=OUT):
    con = sqlite3.connect(db)
    rows = con.execute("select id,key,title from instruments where branch='unclassified'").fetchall()
    overrides = {}
    stats = {'total': len(rows), 'classified': 0, 'ambiguous': 0, 'no_evidence': 0}
    for iid, key, title in rows:
        body = ' '.join(
            text or ''
            for (text,) in con.execute('select text from articles where instrument_id=? order by id limit 4', (iid,))
        )
        haystack = norm(f'{title} {body[:2500]}')
        scores = {}
        for branch, words in BRANCH_WORDS.items():
            hits = set()
            for w in words:
                if norm(w) in haystack:
                    hits.add(w)
            if hits:
                scores[branch] = hits
        if not scores:
            stats['no_evidence'] += 1
            continue
        ranked = sorted(scores.items(), key=lambda kv: -len(kv[1]))
        best, hits = ranked[0]
        runner = len(ranked[1][1]) if len(ranked) > 1 else 0
        if len(hits) >= 2 and len(hits) - runner >= 1:
            overrides[key] = best
            stats['classified'] += 1
        else:
            stats['ambiguous'] += 1
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as fh:
        json.dump({'v': 1, 'note': "branch assigned from the instrument's own title and first articles", 'branches': overrides}, fh, ensure_ascii=False, indent=1)
    print(json.dumps(stats, ensure_ascii=False))
    print('overrides', len(overrides), 'bytes', os.path.getsize(out))


if __name__ == '__main__':
    main(*sys.argv[1:])
