import { seed } from '../data/seed';
import type { DiagnosedError, ErrorTypeId } from '../data/types';

export interface ErrorTypeStyle {
  label: string;
  underlineClass: string;
  textClass: string;
  borderClass: string;
  bgActiveClass: string;
}

export const ERROR_TYPE_STYLES: Record<ErrorTypeId, ErrorTypeStyle> = {
  articles: {
    label: 'Articles',
    underlineClass: 'decoration-amber-400',
    textClass: 'text-amber-400',
    borderClass: 'border-amber-500/45',
    bgActiveClass: 'bg-amber-500/20',
  },
  calques: {
    label: 'Urdu Calque',
    underlineClass: 'decoration-red-400',
    textClass: 'text-red-400',
    borderClass: 'border-red-500/45',
    bgActiveClass: 'bg-red-500/20',
  },
  prepositions: {
    label: 'Prepositions',
    underlineClass: 'decoration-sky-400',
    textClass: 'text-sky-400',
    borderClass: 'border-sky-500/45',
    bgActiveClass: 'bg-sky-500/20',
  },
  tense_aspect: {
    label: 'Tense & Aspect',
    underlineClass: 'decoration-violet-400',
    textClass: 'text-violet-400',
    borderClass: 'border-violet-500/45',
    bgActiveClass: 'bg-violet-500/20',
  },
  word_choice: {
    label: 'Word Choice',
    underlineClass: 'decoration-orange-400',
    textClass: 'text-orange-400',
    borderClass: 'border-orange-500/45',
    bgActiveClass: 'bg-orange-500/20',
  },
  collocations: {
    label: 'Collocations',
    underlineClass: 'decoration-teal-400',
    textClass: 'text-teal-400',
    borderClass: 'border-teal-500/45',
    bgActiveClass: 'bg-teal-500/20',
  },
  word_order: {
    label: 'Word Order',
    underlineClass: 'decoration-pink-400',
    textClass: 'text-pink-400',
    borderClass: 'border-pink-500/45',
    bgActiveClass: 'bg-pink-500/20',
  },
  sv_agreement: {
    label: 'Subject-Verb',
    underlineClass: 'decoration-rose-400',
    textClass: 'text-rose-400',
    borderClass: 'border-rose-500/45',
    bgActiveClass: 'bg-rose-500/20',
  },
  mechanics: {
    label: 'Mechanics',
    underlineClass: 'decoration-slate-300',
    textClass: 'text-slate-300',
    borderClass: 'border-slate-500/45',
    bgActiveClass: 'bg-slate-500/20',
  },
  register_tone: {
    label: 'Register & Tone',
    underlineClass: 'decoration-indigo-400',
    textClass: 'text-indigo-400',
    borderClass: 'border-indigo-500/45',
    bgActiveClass: 'bg-indigo-500/20',
  },
  self_undermining: {
    label: 'Self-Undermining',
    underlineClass: 'decoration-yellow-300',
    textClass: 'text-yellow-300',
    borderClass: 'border-yellow-500/45',
    bgActiveClass: 'bg-yellow-500/20',
  },
  disfluency: {
    label: 'Disfluency',
    underlineClass: 'decoration-slate-400',
    textClass: 'text-slate-400',
    borderClass: 'border-slate-500/45',
    bgActiveClass: 'bg-slate-500/20',
  },
};

export function getErrorTypeStyle(type: string): ErrorTypeStyle {
  return (
    ERROR_TYPE_STYLES[type as ErrorTypeId] ?? ERROR_TYPE_STYLES.word_choice
  );
}

export function getErrorTypeFullLabel(type: string): string {
  const def = seed.errorTypes.find((e) => e.id === type);
  return def ? def.label : getErrorTypeStyle(type).label;
}

export interface TextSegment {
  text: string;
  error?: DiagnosedError;
  errorIndex?: number;
}

interface MatchedSpan {
  start: number;
  end: number;
  error: DiagnosedError;
  errorIndex: number;
}

function overlapsAny(start: number, end: number, spans: MatchedSpan[]): boolean {
  return spans.some((s) => start < s.end && end > s.start);
}

function findNonOverlappingIndex(
  haystack: string,
  needle: string,
  fromIndex: number,
  maxEnd: number,
  existingSpans: MatchedSpan[]
): number {
  let cursor = Math.max(0, fromIndex);
  while (cursor < maxEnd) {
    const idx = haystack.indexOf(needle, cursor);
    if (idx === -1 || idx + needle.length > maxEnd) return -1;
    if (!overlapsAny(idx, idx + needle.length, existingSpans)) {
      return idx;
    }
    cursor = idx + 1;
  }
  return -1;
}

/**
 * Matches each diagnosed error's exact `original` substring against `text`.
 * Prefers matching inside the reported sentence's span first, then anywhere in `text`.
 * If `original` cannot be found character-exactly, drops the underline gracefully and logs a warning.
 */
export function buildAnnotatedSegments(
  text: string,
  errors: DiagnosedError[],
  sentences: string[] = []
): { segments: TextSegment[]; matchedErrorIndices: Set<number>; droppedCount: number } {
  const spans: MatchedSpan[] = [];
  const matchedErrorIndices = new Set<number>();
  let droppedCount = 0;

  // Precompute approximate sentence ranges inside `text`
  const sentenceRanges: { start: number; end: number }[] = [];
  let searchPos = 0;
  for (const sent of sentences) {
    const trimmed = sent.trim();
    if (!trimmed) {
      sentenceRanges.push({ start: 0, end: text.length });
      continue;
    }
    const idx = text.indexOf(trimmed, searchPos);
    if (idx !== -1) {
      sentenceRanges.push({ start: idx, end: idx + trimmed.length });
      searchPos = idx + trimmed.length;
    } else {
      const anyIdx = text.indexOf(trimmed);
      if (anyIdx !== -1) {
        sentenceRanges.push({ start: anyIdx, end: anyIdx + trimmed.length });
      } else {
        sentenceRanges.push({ start: 0, end: text.length });
      }
    }
  }

  errors.forEach((error, errorIndex) => {
    const needle = error.original;
    if (!needle || !needle.trim()) {
      console.warn('[ZeroTranslation] Dropping empty error original:', error);
      droppedCount++;
      return;
    }

    let matchedStart = -1;
    const range = sentenceRanges[error.sentenceIndex];
    if (range) {
      matchedStart = findNonOverlappingIndex(
        text,
        needle,
        range.start,
        range.end,
        spans
      );
    }

    if (matchedStart === -1) {
      matchedStart = findNonOverlappingIndex(text, needle, 0, text.length, spans);
    }

    if (matchedStart === -1) {
      console.warn(
        '[ZeroTranslation] Dropping error underline because exact substring was not found:',
        { original: needle, type: error.type, sentenceIndex: error.sentenceIndex }
      );
      droppedCount++;
      return;
    }

    spans.push({
      start: matchedStart,
      end: matchedStart + needle.length,
      error,
      errorIndex,
    });
    matchedErrorIndices.add(errorIndex);
  });

  spans.sort((a, b) => a.start - b.start);

  const segments: TextSegment[] = [];
  let cursor = 0;

  for (const span of spans) {
    if (span.start > cursor) {
      segments.push({ text: text.slice(cursor, span.start) });
    }
    segments.push({
      text: text.slice(span.start, span.end),
      error: span.error,
      errorIndex: span.errorIndex,
    });
    cursor = span.end;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor) });
  }

  return { segments, matchedErrorIndices, droppedCount };
}

// ============================================================================
// Word-level LCS Diff for Side-by-Side / Stacked Native Version Comparison
// ============================================================================

export interface DiffToken {
  text: string;
  kind: 'equal' | 'changed';
}

function tokenizeWords(input: string): string[] {
  // Split into alternating words/punctuation and whitespace so layout/newlines are preserved
  return input.match(/\S+|\s+/g) ?? [];
}

function normalizeToken(token: string): string {
  return token.toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/gi, '');
}

export function computeWordDiff(
  originalText: string,
  nativeText: string
): { originalTokens: DiffToken[]; nativeTokens: DiffToken[] } {
  const aAll = tokenizeWords(originalText);
  const bAll = tokenizeWords(nativeText);

  const aWordIndices: number[] = [];
  const aWords: string[] = [];
  aAll.forEach((tok, idx) => {
    if (tok.trim()) {
      aWordIndices.push(idx);
      aWords.push(normalizeToken(tok));
    }
  });

  const bWordIndices: number[] = [];
  const bWords: string[] = [];
  bAll.forEach((tok, idx) => {
    if (tok.trim()) {
      bWordIndices.push(idx);
      bWords.push(normalizeToken(tok));
    }
  });

  const m = aWords.length;
  const n = bWords.length;

  // Guard DP size for very long texts
  if (m * n > 250000) {
    return {
      originalTokens: [{ text: originalText, kind: 'equal' }],
      nativeTokens: [{ text: nativeText, kind: 'equal' }],
    };
  }

  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (aWords[i] && aWords[i] === bWords[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const matchedA = new Set<number>();
  const matchedB = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aWords[i] && aWords[i] === bWords[j]) {
      matchedA.add(aWordIndices[i]);
      matchedB.add(bWordIndices[j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }

  const originalTokens: DiffToken[] = aAll.map((tok, idx) => ({
    text: tok,
    kind: !tok.trim() || matchedA.has(idx) ? 'equal' : 'changed',
  }));

  const nativeTokens: DiffToken[] = bAll.map((tok, idx) => ({
    text: tok,
    kind: !tok.trim() || matchedB.has(idx) ? 'equal' : 'changed',
  }));

  return { originalTokens, nativeTokens };
}

// ============================================================================
// Natural Vocab Usage Detection (prompted = false)
// ============================================================================

export interface DetectedVocabUsage {
  vocabId: string;
  phrase: string;
  sentence: string;
}

function extractCleanCandidatePhrases(rawPhrase: string): string[] {
  // Strip parenthetical hints, arrows, and prompt annotations from seed vocab phrases
  const cleaned = rawPhrase
    .replace(/^YOUR\s+\w+\)\s*/i, '')
    .replace(/^Exchange\s+/i, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\+\s*[\w/-]+/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .trim();

  if (cleaned.includes('→')) return [];

  return cleaned
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length >= 4 && /^[a-zA-Z' -]+$/.test(s));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface VocabGuardError {
  type: string;
  sentenceIndex?: number;
  sentence?: string;
  original?: string;
}

const VOCAB_DISQUALIFYING_ERROR_TYPES = new Set(['word_choice', 'collocations']);

const IRREGULAR_INFLECTIONS: Record<string, string[]> = {
  be: ['be', 'am', 'is', 'are', 'was', 'were', 'been', 'being'],
  have: ['have', 'has', 'had', 'having'],
  do: ['do', 'does', 'did', 'done', 'doing'],
  go: ['go', 'goes', 'went', 'gone', 'going'],
  get: ['get', 'gets', 'got', 'gotten', 'getting'],
  take: ['take', 'takes', 'took', 'taken', 'taking'],
  make: ['make', 'makes', 'made', 'making'],
  come: ['come', 'comes', 'came', 'coming'],
  run: ['run', 'runs', 'ran', 'running'],
  put: ['put', 'puts', 'putting'],
  set: ['set', 'sets', 'setting'],
  bring: ['bring', 'brings', 'brought', 'bringing'],
  keep: ['keep', 'keeps', 'kept', 'keeping'],
  give: ['give', 'gives', 'gave', 'given', 'giving'],
  find: ['find', 'finds', 'found', 'finding'],
  hold: ['hold', 'holds', 'held', 'holding'],
  fall: ['fall', 'falls', 'fell', 'fallen', 'falling'],
  break: ['break', 'breaks', 'broke', 'broken', 'breaking'],
  speak: ['speak', 'speaks', 'spoke', 'spoken', 'speaking'],
  tell: ['tell', 'tells', 'told', 'telling'],
  hear: ['hear', 'hears', 'heard', 'hearing'],
  see: ['see', 'sees', 'saw', 'seen', 'seeing'],
  pay: ['pay', 'pays', 'paid', 'paying'],
  build: ['build', 'builds', 'built', 'building'],
  lead: ['lead', 'leads', 'led', 'leading'],
  let: ['let', 'lets', 'letting'],
  cut: ['cut', 'cuts', 'cutting'],
  catch: ['catch', 'catches', 'caught', 'catching'],
  stand: ['stand', 'stands', 'stood', 'standing'],
  lose: ['lose', 'loses', 'lost', 'losing'],
  meet: ['meet', 'meets', 'met', 'meeting'],
  draw: ['draw', 'draws', 'drew', 'drawn', 'drawing'],
  bite: ['bite', 'bites', 'bit', 'bitten', 'biting'],
  leave: ['leave', 'leaves', 'left', 'leaving'],
  think: ['think', 'thinks', 'thought', 'thinking'],
  write: ['write', 'writes', 'wrote', 'written', 'writing'],
  understand: ['understand', 'understands', 'understood', 'understanding'],
  know: ['know', 'knows', 'knew', 'known', 'knowing'],
  send: ['send', 'sends', 'sent', 'sending'],
  spend: ['spend', 'spends', 'spent', 'spending'],
  feel: ['feel', 'feels', 'felt', 'feeling'],
  grow: ['grow', 'grows', 'grew', 'grown', 'growing'],
  stick: ['stick', 'sticks', 'stuck', 'sticking'],
  lay: ['lay', 'lays', 'laid', 'laying'],
  say: ['say', 'says', 'said', 'saying'],
};

const NON_INFLECTED_WORDS = new Set([
  'a', 'an', 'the', 'in', 'on', 'at', 'to', 'of', 'for', 'by', 'up', 'out',
  'off', 'with', 'from', 'over', 'into', 'onto', 'about', 'around', 'through',
  'down', 'away', 'back', 'ahead', 'under', 'after', 'before', 'between',
  'that', 'this', 'these', 'those', 'it', 'its', 'my', 'your', 'our', 'their',
  'his', 'her', 'me', 'you', 'we', 'they', 'i', 'and', 'or', 'but', 'not',
  'no', 'so', 'as', 'if', 'just', 'very', 'more', 'most', 'still', 'right',
]);

function buildWordInflectionPattern(rawWord: string): string {
  const lower = rawWord.toLowerCase();
  if (!/^[a-z]+$/.test(lower) || lower.length < 2 || NON_INFLECTED_WORDS.has(lower)) {
    return escapeRegExp(rawWord);
  }

  const irregular = IRREGULAR_INFLECTIONS[lower];
  if (irregular) {
    return `(?:${irregular.map(escapeRegExp).join('|')})`;
  }

  // Already -ing (e.g. "getting", "ongoing") or adverbs (-ly): keep base + optional plural
  if (lower.endsWith('ly') || lower.endsWith('ing')) {
    return escapeRegExp(rawWord);
  }

  // Consonant + y -> y | ies | ied | ying (e.g., clarify -> clarified, verify -> verified)
  if (lower.length >= 4 && /[^aeiou]y$/.test(lower)) {
    const stem = escapeRegExp(lower.slice(0, -1));
    return `${stem}(?:y|ies|ied|ying)`;
  }

  // Silent -e (e.g., streamline, escalate, resolve, apologize, prioritize, decline, juggle)
  if (lower.length >= 4 && /[^aeiou]e$/.test(lower) && !lower.endsWith('ee')) {
    const stem = escapeRegExp(lower.slice(0, -1));
    return `${stem}(?:e|es|ed|ing)`;
  }

  // Sibilants (-s, -x, -z, -ch, -sh) e.g., assess -> assessed / assessing / assesses
  if (/(?:s|x|z|ch|sh)$/.test(lower)) {
    return `${escapeRegExp(lower)}(?:es|ed|ing)?`;
  }

  // Short CVC verb (e.g., wrap -> wrapped, step -> stepped, plan -> planned, drop -> dropped)
  if (lower.length >= 3 && /[aeiou][bcdfgklmnprtvz]$/.test(lower) && !/[aeiou]{2}[bcdfgklmnprtvz]$/.test(lower)) {
    const last = escapeRegExp(lower[lower.length - 1]);
    return `${escapeRegExp(lower)}(?:s|ed|ing|${last}ed|${last}ing)?`;
  }

  // Regular base (follow -> followed/following/follows, loop -> looped, worsen -> worsened)
  return `${escapeRegExp(lower)}(?:s|es|ed|ing)?`;
}

export function buildInflectedPhraseRegex(candidate: string): RegExp {
  const tokens = candidate.trim().split(/\s+/);
  if (tokens.length === 1) {
    return new RegExp(`\\b${buildWordInflectionPattern(tokens[0])}\\b`, 'i');
  }

  // For multi-word phrases, inflect the first inflectable head word (e.g. "follow up" -> "followed up",
  // "come up with" -> "came up with", "apologize for the inconvenience" -> "apologized for the inconvenience")
  let inflectedHead = false;
  const parts = tokens.map((tok) => {
    const lower = tok.toLowerCase();
    if (!inflectedHead && /^[a-z]+$/.test(lower) && !NON_INFLECTED_WORDS.has(lower)) {
      inflectedHead = true;
      return buildWordInflectionPattern(tok);
    }
    return escapeRegExp(tok);
  });

  return new RegExp(`\\b${parts.join('\\s+')}\\b`, 'i');
}

function normalizeForMatch(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function detectUsedVocabItems(
  text: string,
  sentences: string[],
  errors: VocabGuardError[] = []
): DetectedVocabUsage[] {
  if (!text.trim()) return [];
  const sentenceList =
    sentences.length > 0
      ? sentences
      : text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

  // Build disqualification sets for sentences with word_choice or collocations errors
  const blockedIndices = new Set<number>();
  const blockedSentences: string[] = [];
  const blockedOriginals: string[] = [];

  for (const err of errors) {
    if (!VOCAB_DISQUALIFYING_ERROR_TYPES.has(err.type)) continue;
    if (typeof err.sentenceIndex === 'number' && err.sentenceIndex >= 0) {
      blockedIndices.add(err.sentenceIndex);
    }
    if (err.sentence && err.sentence.trim()) {
      blockedSentences.push(normalizeForMatch(err.sentence));
    }
    if (err.original && err.original.trim()) {
      blockedOriginals.push(normalizeForMatch(err.original));
    }
  }

  const isSentenceBlocked = (sent: string, idx: number): boolean => {
    if (blockedIndices.has(idx)) return true;
    const normSent = normalizeForMatch(sent);
    if (!normSent) return false;
    for (const bs of blockedSentences) {
      if (bs === normSent || bs.includes(normSent) || normSent.includes(bs)) {
        return true;
      }
    }
    for (const bo of blockedOriginals) {
      if (bo.length >= 2 && normSent.includes(bo)) {
        return true;
      }
    }
    return false;
  };

  const detected: DetectedVocabUsage[] = [];
  const seenIds = new Set<string>();

  for (const item of seed.vocab) {
    if (seenIds.has(item.id)) continue;
    const candidates = extractCleanCandidatePhrases(item.p);
    for (const candidate of candidates) {
      const regex = buildInflectedPhraseRegex(candidate);
      if (!regex.test(text)) continue;

      // Require at least one matching sentence with NO word_choice/collocations error
      const cleanSentence = sentenceList.find(
        (s, idx) => regex.test(s) && !isSentenceBlocked(s, idx)
      );
      if (cleanSentence) {
        detected.push({
          vocabId: item.id,
          phrase: candidate,
          sentence: cleanSentence.trim(),
        });
        seenIds.add(item.id);
        break;
      }
    }
  }

  return detected;
}

export function splitSentencesFallback(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
