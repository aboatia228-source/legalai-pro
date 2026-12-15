/**
 * Arabic text normalisation, matching the offline engine byte for byte.
 *
 * The engine indexes his corpus with these exact folds, so the app has to fold the same way or a
 * search that works in the engine would miss here. Digits are folded to ASCII, أ/إ/آ/ٱ → ا,
 * ى → ي, ة → ه, ؤ → و, ئ → ي, tatweel and harakat dropped, and a leading "ال" stripped from tokens.
 */

export const STOP = new Set(
  `من في على عن الي الى ان انه او ثم قد كان كانت هذا هذه ذلك التي الذي الذين ما لا لم لن
   هو هي هم كل بعض غير بين بعد قبل عند حتي مع ايضا كما لكن بل اذا لو حيث منذ خلال ضد نحو دون سوي
   عليه عليها عليهما لهم لها به بها منه منها فيه فيها و`.split(/\s+/).filter(Boolean)
);

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function normalise(value: string): string {
  let out = String(value || '').normalize('NFKC');
  out = out.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
  out = out
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ـ/g, '');
  out = out.replace(/[\u064B-\u0652\u0670]/g, '');
  return out.replace(/\s+/g, ' ').trim();
}

export function stripAl(token: string): string {
  return token.startsWith('ال') && token.length > 4 ? token.slice(2) : token;
}

export function tokenise(value: string): string[] {
  return normalise(value)
    .split(/[^\u0621-\u064A0-9]+/)
    .filter(Boolean)
    .map(stripAl);
}

const SUFFIXES = ['ها', 'هم', 'هن', 'كم', 'نا', 'ون', 'ين', 'ات', 'ه', 'ي', 'ك'];

export function stem(token: string): string {
  for (const suffix of SUFFIXES) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 3) {
      return token.slice(0, token.length - suffix.length);
    }
  }
  return token;
}

/** stem → earliest position, with the conjunction variants (و/ف/ب/ل + word) folded in. */
export function positionMap(tokens: string[]): Map<string, number> {
  const map = new Map<string, number>();
  tokens.forEach((token, index) => {
    const variants = new Set([token]);
    if (token.length > 4 && 'وفبل'.includes(token[0])) variants.add(token.slice(1));
    for (const variant of variants) {
      const key = stem(stripAl(variant));
      if (!map.has(key)) map.set(key, index);
    }
  });
  return map;
}

export interface KeyHits {
  hits: string[];
  pos: number | null;
}

/** Which of the keys the tokens contain, and the earliest position any of them appears at. */
export function hitsWithPosition(tokens: string[], keys: string[], map?: Map<string, number>): KeyHits {
  const positions = map || positionMap(tokens);
  const hits: string[] = [];
  let pos: number | null = null;
  for (const key of keys) {
    const keyStem = stem(key);
    let at = positions.get(keyStem);
    if (at === undefined && keyStem.length >= 4) {
      for (const [candidate, index] of positions) {
        if (candidate.startsWith(keyStem) || (candidate.length >= 4 && keyStem.startsWith(candidate))) {
          at = index;
          break;
        }
      }
    }
    if (at !== undefined) {
      hits.push(key);
      pos = pos === null ? at : Math.min(pos, at);
    }
  }
  return { hits, pos };
}

/** Arabic-Indic digits, the way his pleadings and the engine's citations write article numbers. */
export function arabicDigits(value: string | number): string {
  return String(value).replace(/[0-9]/g, (d) => ARABIC_DIGITS[Number(d)]);
}
