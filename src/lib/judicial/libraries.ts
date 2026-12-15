/**
 * مكتبات الموسوعة: كل فرع بقى مكتبة لها مراجعها.
 *
 * المراجع هنا هي النصوص اللي فعلاً متحوّلة في التطبيق (ملفات القانون في
 * core-articles.json، ومواعيد السقوط في deadlines.ts). مفيش مكتبة بتعرض
 * مرجع مش موجود، والمكتبة اللي محتواها لسه مش متحوّل بتقول كده صريح.
 */

import { articleCount, articlesOfCode, codeTitle, hasCode, withinCode } from './corpus';
import type { CoreArticle, ScoredArticle } from './corpus';
import { DEADLINE_FAMILIES } from './deadlines';
import { tokenise } from './normalise';

export type LibraryKind = 'codes' | 'deadlines' | 'pending';

export interface LibraryRef {
  /** كود القانون زي 131/1948، أو معرّف عائلة الميعاد. */
  key: string;
  title: string;
  articles?: number;
}

export interface Library {
  id: string;
  title: string;
  desc: string;
  kind: LibraryKind;
  /** أكواد القوانين اللي المكتبة بتعتمد عليها. */
  codes: string[];
  /** ملاحظة تظهر للمستخدم لما المكتبة محتاجة مصدر لسه. */
  note?: string;
}

export const LIBRARIES: Library[] = [
  {
    id: 'civil-claims',
    title: 'صيغ دعوى مدنية',
    desc: 'دعاوى صحة ونفاذ، الفسخ، التعويض، الطرد، ومنازعات العقود — مع مواد القانون المدني والإثبات.',
    kind: 'codes',
    codes: ['131/1948', '25/1968'],
  },
  {
    id: 'family-claims',
    title: 'صيغ دعوى أحوال',
    desc: 'النفقات، الخلع، الطلاق للضرر، الحضانة والرؤية، وإثبات الزواج والنسب.',
    kind: 'codes',
    codes: ['25/1929', '100/1985'],
  },
  {
    id: 'criminal-claims',
    title: 'صيغ دعوى الجنائية',
    desc: 'الجنح المباشرة والشكاوى والطعن بالتزوير، مع قانون العقوبات والإجراءات الجنائية.',
    kind: 'codes',
    codes: ['58/1937', '150/1950', '174/2025'],
  },
  {
    id: 'procedures',
    title: 'إجراءات دعاوى',
    desc: 'أوامر الأداء، أوامر المنع من السفر، الاستئناف، النقض، المعارضة، وقيد الدعاوى.',
    kind: 'codes',
    codes: ['13/1968'],
  },
  {
    id: 'contracts',
    title: 'صيغ العقود',
    desc: 'عقود البيع والإيجار والمقاولة والوكالات والشركات، مع نصوص القانون المدني والتجارة.',
    kind: 'codes',
    codes: ['131/1948', '17/1999', '159/1981', '11/2018'],
  },
  {
    id: 'cassation',
    title: 'أحكام محكمة النقض',
    desc: 'مبادئ دوائر النقض المدنية والتجارية والجنائية والعمالية.',
    kind: 'pending',
    codes: [],
    note: 'نصوص أحكام النقض مش محوّلة للتطبيق لسه. مطلوب قرار: تجهيزها من مكتبتك، ولا نجايبها من مصدر رسمي؟',
  },
  {
    id: 'defences',
    title: 'الدفوع القانونية',
    desc: 'الدفوع الشكلية والموضوعية وفقاً للمرافعات والمدني والإثبات.',
    kind: 'pending',
    codes: [],
    note: 'ملفات الدفوع موجودة في مكتبتك على الكمبيوتر، ولسه مش محوّلة لنسخة الموبايل. محتاجة قرار المصدر.',
  },
  {
    id: 'memos',
    title: 'المذكرات القانونية',
    desc: 'مذكرات الدفاع والرد على التقارير الختامية والطلبات الجازمة.',
    kind: 'pending',
    codes: [],
    note: 'المذكرات موجودة في مكتبتك على الكمبيوتر، ولسه مش محوّلة لنسخة الموبايل. محتاجة قرار المصدر.',
  },
  {
    id: 'deadlines',
    title: 'مواعيد السقوط',
    desc: 'المواعيد اللي بيحددها القانون: الطعن بالنقض، الاستئناف، المعارضة، والطعن في الأحكام.',
    kind: 'deadlines',
    codes: [],
  },
];

export function libraryById(id: string): Library | undefined {
  return LIBRARIES.find((l) => l.id === id);
}

/** مراجع المكتبة: القوانين اللي فيها مواد فعلية، أو عائلات المواعيد. */
export function libraryRefs(library: Library): LibraryRef[] {
  if (library.kind === 'codes') {
    return library.codes
      .filter((code) => hasCode(code))
      .map((code) => ({
        key: code,
        title: codeTitle(code),
        articles: articleCount(code),
      }));
  }
  if (library.kind === 'deadlines') {
    return DEADLINE_FAMILIES.map((family) => ({
      key: family.id,
      title: family.ar,
      articles: 1,
    }));
  }
  return [];
}

/** بحث جوه مكتبة: بيدوّر في كل قوانينها ويرجّع أفضل المواد. */
export function searchLibrary(library: Library, query: string, limit = 30): ScoredArticle[] {
  const terms = tokenise(query);
  if (!terms.length) return [];
  const hits: ScoredArticle[] = [];
  for (const code of library.codes) hits.push(...withinCode(code, terms, limit));
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}

export function deadlineFamilies() {
  return DEADLINE_FAMILIES;
}

export type { CoreArticle, ScoredArticle };
