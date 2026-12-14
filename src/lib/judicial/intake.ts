/**
 * Intake: what the facts actually contain, and what must never be treated as established.
 *
 * The numbers that matter in a pleading (case number, dates, amounts) are the ones he typed.
 * Anything that appears only in text pulled off a scanned document is marked as unverified and
 * reported as such rather than written into the draft as fact.
 */

import { normalise } from './normalise';

export interface Intake {
  facts: string;
  caseNumbers: string[];
  dates: string[];
  amounts: string[];
  /** Numbers that only appear in text extracted from scanned documents. */
  unverifiedNumbers: string[];
  gender: 'male' | 'female';
  hasOpponentArguments: boolean;
  factsLength: number;
}

const CASE_NO = /\b\d{1,6}\s*\/\s*\d{4}\b/g;
const DATE = /\b\d{1,2}\s*\/\s*\d{1,2}\s*\/\s*\d{2,4}\b/g;
const AMOUNT = /\b\d[\d.,]{2,}\b/g;

function collect(text: string, pattern: RegExp): string[] {
  const found = normalise(text).match(pattern) || [];
  return Array.from(new Set(found.map((value) => value.replace(/\s+/g, ''))));
}

export function readIntake(input: {
  facts: string;
  plaintiffGender?: 'male' | 'female';
  typedContext?: string;
  extractedDocuments?: string;
  opponentArguments?: string;
}): Intake {
  const typed = input.facts || '';
  const context = input.typedContext || '';
  const documents = input.extractedDocuments || '';

  const typedNumbers = new Set([
    ...collect(typed, CASE_NO),
    ...collect(typed, DATE),
    ...collect(typed, AMOUNT),
    ...collect(context, CASE_NO),
    ...collect(context, DATE),
    ...collect(context, AMOUNT),
  ]);

  const fromDocuments = [
    ...collect(documents, CASE_NO),
    ...collect(documents, DATE),
    ...collect(documents, AMOUNT),
  ].filter((value) => !typedNumbers.has(value));

  return {
    facts: typed,
    caseNumbers: collect(typed, CASE_NO).concat(collect(context, CASE_NO)),
    dates: collect(typed, DATE).concat(collect(context, DATE)),
    amounts: collect(typed, AMOUNT),
    unverifiedNumbers: Array.from(new Set(fromDocuments)),
    gender: input.plaintiffGender === 'female' ? 'female' : 'male',
    hasOpponentArguments: Boolean((input.opponentArguments || '').trim()),
    factsLength: typed.trim().length,
  };
}
