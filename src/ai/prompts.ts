import { Type, type Schema } from '@google/genai';
import type {
  DiagnosisResult,
  ErrorTypeId,
  FlowAnalyzeResult,
  GymCheckResult,
  GymGenerateResult,
  RewriteCheckResult,
  VocabCheckResult,
} from '../data/types';

export interface PromptSpec<T> {
  task: string;
  systemInstruction: string;
  responseSchema: Schema;
  temperature: number;
  validate?: (data: unknown) => data is T;
}

export interface GeminiTestResult {
  status: string;
  correctedSentence: string;
  errorType: string;
  note: string;
}

export interface GeneratedTaskScenario {
  kind: 'email' | 'cx_email' | 'tone_lab' | 'essay';
  title: string;
  instructions: string;
  // email fields
  recipientName?: string;
  relationship?: string;
  situation?: string;
  goal?: string;
  // cx_email fields
  customerName?: string;
  customerTone?: 'angry' | 'confused' | 'polite';
  customerSubject?: string;
  customerEmail?: string;
  issueCategory?: string;
  // tone_lab fields
  baseMessage?: string;
  // essay fields
  essayTopic?: string;
  essayDomain?: string;
}

const WRITING_ERROR_TYPE_ENUM: ErrorTypeId[] = [
  'articles',
  'calques',
  'prepositions',
  'tense_aspect',
  'word_choice',
  'collocations',
  'word_order',
  'sv_agreement',
  'mechanics',
  'register_tone',
  'self_undermining',
];

const ERROR_TYPE_SET = new Set<string>(WRITING_ERROR_TYPE_ENUM);

export const PROMPTS = {
  testConnection: {
    task: 'test_connection',
    systemInstruction:
      'You are an American English writing coach verifying a structured JSON connection for Zero Translation. Fix the provided Urdu-calque sentence into natural American English and return strictly valid JSON matching the schema.',
    temperature: 0.2,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        status: {
          type: Type.STRING,
          description: 'Always set to "ok".',
        },
        correctedSentence: {
          type: Type.STRING,
          description: 'Natural American English correction of the input sentence.',
        },
        errorType: {
          type: Type.STRING,
          description: 'Primary error category id, e.g. calques or articles.',
        },
        note: {
          type: Type.STRING,
          description: 'One concise sentence explaining the fix.',
        },
      },
      required: ['status', 'correctedSentence', 'errorType', 'note'],
    } satisfies Schema,
    validate: (data: unknown): data is GeminiTestResult => {
      if (!data || typeof data !== 'object') return false;
      const obj = data as Record<string, unknown>;
      return (
        typeof obj.status === 'string' &&
        typeof obj.correctedSentence === 'string' &&
        typeof obj.errorType === 'string' &&
        typeof obj.note === 'string'
      );
    },
  } satisfies PromptSpec<GeminiTestResult>,

  diagnose: {
    task: 'diagnose',
    systemInstruction: `You are a strict, precise American English writing coach for an Urdu-speaking learner (receptive C1, productive B1+). Diagnose the learner's text exactly as written.

Rules:
- Flag ONLY real errors and clearly unnatural phrasing that an American native speaker would notice. Do not flag valid stylistic choices. Do not rewrite his ideas or add content.
- Every error MUST quote the exact character-for-character substring from his text in "original" (verbatim spelling, capitalization, and punctuation so the app can underline it directly in the text). Give the corrected substring in "corrected", an error type strictly from this fixed list: articles, calques, prepositions, tense_aspect, word_choice, collocations, word_order, sv_agreement, mechanics, register_tone, self_undermining.
- Keep "explanation" plain-English and 20 words or fewer. Set "severity" to "major" or "minor", and "l1Transfer" to true when driven by Urdu transfer (e.g. dropped articles, Urdu calques, for/since/from confusion, tense/aspect transfer).
- Pay special attention to: missing or extra articles (a/an/the); Urdu word-for-word calques (e.g. "take a start", "from the past two years", "in this week", "speaking lie", "my today's work"); present perfect vs past simple; for/since/from with time; indirect question word order; and self-undermining statements that make him sound weaker than he is.
- Split his text cleanly into an ordered array of exact sentences in "sentences", and set each error's "sentenceIndex" (0-based) to the sentence containing that exact "original" substring.
- frameworkCheck: for the requested framework, list which parts are present and which are missing, plus a concise note.
- toneCheck: does the tone fit the reader and situation? Provide fits (boolean) and a one-sentence note.
- strengths: never praise without evidence. Max 2 strengths, each quoting a phrase from his text.
- upgrades: max 3 plain-to-stronger phrase upgrades from his text, preferring natural phrases from his target vocabulary list when relevant.
- nativeVersion: rewrite the SAME content, same length (±15%), same ideas, in clear, natural American professional English. Not fancier than needed.`,
    temperature: 0.2,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        score: {
          type: Type.NUMBER,
          description: 'Overall writing quality score from 0 to 100.',
        },
        cefrEstimate: {
          type: Type.STRING,
          description: 'Estimated CEFR level of this writing sample, e.g. B1+, B2, B2+, C1.',
        },
        wordCount: {
          type: Type.INTEGER,
          description: 'Total word count of the submitted text.',
        },
        errorsPer100Words: {
          type: Type.NUMBER,
          description: 'Calculated error rate per 100 words, rounded to 1 decimal place.',
        },
        sentences: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Ordered list of exact sentences extracted verbatim from the learner text.',
        },
        errors: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              original: {
                type: Type.STRING,
                description: 'Character-exact verbatim substring from the learner text.',
              },
              corrected: {
                type: Type.STRING,
                description: 'Natural American English replacement for the original substring.',
              },
              type: {
                type: Type.STRING,
                enum: WRITING_ERROR_TYPE_ENUM,
                description: 'Error type ID from the fixed taxonomy.',
              },
              explanation: {
                type: Type.STRING,
                description: 'Plain-English explanation, 20 words or fewer.',
              },
              severity: {
                type: Type.STRING,
                enum: ['major', 'minor'],
              },
              l1Transfer: {
                type: Type.BOOLEAN,
                description: 'True if caused by Urdu L1 transfer.',
              },
              sentenceIndex: {
                type: Type.INTEGER,
                description: '0-based index into the sentences array.',
              },
            },
            required: [
              'original',
              'corrected',
              'type',
              'explanation',
              'severity',
              'l1Transfer',
              'sentenceIndex',
            ],
          },
        },
        frameworkCheck: {
          type: Type.OBJECT,
          properties: {
            framework: { type: Type.STRING },
            present: { type: Type.ARRAY, items: { type: Type.STRING } },
            missing: { type: Type.ARRAY, items: { type: Type.STRING } },
            note: { type: Type.STRING },
          },
          required: ['framework', 'present', 'missing', 'note'],
        },
        toneCheck: {
          type: Type.OBJECT,
          properties: {
            fits: { type: Type.BOOLEAN },
            note: { type: Type.STRING },
          },
          required: ['fits', 'note'],
        },
        strengths: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'At most 2 evidence-backed strengths, each quoting his text.',
        },
        upgrades: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              plain: { type: Type.STRING },
              better: { type: Type.STRING },
            },
            required: ['plain', 'better'],
          },
          description: 'At most 3 plain-to-stronger phrase upgrades.',
        },
        nativeVersion: {
          type: Type.STRING,
          description: 'Full natural American English rewrite of the same content and length (±15%).',
        },
      },
      required: [
        'score',
        'cefrEstimate',
        'wordCount',
        'errorsPer100Words',
        'sentences',
        'errors',
        'frameworkCheck',
        'toneCheck',
        'strengths',
        'upgrades',
        'nativeVersion',
      ],
    } satisfies Schema,
    validate: (data: unknown): data is DiagnosisResult => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      if (
        typeof d.score !== 'number' ||
        typeof d.cefrEstimate !== 'string' ||
        typeof d.wordCount !== 'number' ||
        typeof d.errorsPer100Words !== 'number' ||
        typeof d.nativeVersion !== 'string' ||
        !Array.isArray(d.sentences) ||
        !Array.isArray(d.errors) ||
        !Array.isArray(d.strengths) ||
        !Array.isArray(d.upgrades) ||
        !d.frameworkCheck ||
        typeof d.frameworkCheck !== 'object' ||
        !d.toneCheck ||
        typeof d.toneCheck !== 'object'
      ) {
        return false;
      }
      // Normalize/check each error's type softly so minor invalid types don't break everything
      for (const e of d.errors) {
        if (!e || typeof e !== 'object') return false;
        const errObj = e as Record<string, unknown>;
        if (
          typeof errObj.original !== 'string' ||
          typeof errObj.corrected !== 'string' ||
          typeof errObj.explanation !== 'string' ||
          typeof errObj.sentenceIndex !== 'number'
        ) {
          return false;
        }
        if (typeof errObj.type !== 'string' || !ERROR_TYPE_SET.has(errObj.type)) {
          errObj.type = 'word_choice';
        }
        if (errObj.severity !== 'major' && errObj.severity !== 'minor') {
          errObj.severity = 'major';
        }
      }
      return true;
    },
  } satisfies PromptSpec<DiagnosisResult>,

  rewriteCheck: {
    task: 'rewrite_check',
    systemInstruction: `You are an American English writing coach checking a learner's self-rewrites.
For each item, you receive:
- sentenceIndex
- the original flawed sentence
- the list of errors originally diagnosed in that sentence
- the learner's rewritten sentence

Decide whether every original error is fixed AND whether any new grammar, article, preposition, calque, or unnatural-phrasing errors were introduced.
Accept ANY natural, grammatically correct American English version — it does NOT need to match the suggested correction word-for-word.
Only set fixed = true if all original errors are resolved and no major new errors remain.
Keep "note" to one concise, practical sentence. Do NOT reveal the full corrected sentence in "note".`,
    temperature: 0.15,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        results: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              sentenceIndex: { type: Type.INTEGER },
              fixed: { type: Type.BOOLEAN },
              newErrors: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    original: { type: Type.STRING },
                    corrected: { type: Type.STRING },
                    type: { type: Type.STRING },
                    explanation: { type: Type.STRING },
                  },
                  required: ['original', 'corrected', 'type', 'explanation'],
                },
              },
              note: { type: Type.STRING },
            },
            required: ['sentenceIndex', 'fixed', 'newErrors', 'note'],
          },
        },
      },
      required: ['results'],
    } satisfies Schema,
    validate: (data: unknown): data is RewriteCheckResult => {
      if (!data || typeof data !== 'object') return false;
      const obj = data as Record<string, unknown>;
      if (!Array.isArray(obj.results)) return false;
      return obj.results.every((item) => {
        if (!item || typeof item !== 'object') return false;
        const r = item as Record<string, unknown>;
        return (
          typeof r.sentenceIndex === 'number' &&
          typeof r.fixed === 'boolean' &&
          Array.isArray(r.newErrors) &&
          typeof r.note === 'string'
        );
      });
    },
  } satisfies PromptSpec<RewriteCheckResult>,

  taskGenerate: {
    task: 'task_generate',
    systemInstruction: `You generate realistic English writing training scenarios for Muhammad Abdullah, a 19-year-old Pakistani professional in Lahore with an AI automation (n8n, Python) background preparing to work with American companies and US customers as a Customer Experience Specialist at ibex.

Generate a fresh scenario strictly matching the requested "kind":
- "email": realistic professional email scenario to an American recruiter, manager, client, or colleague. Populate recipientName, relationship, situation, goal, title, instructions.
- "cx_email": realistic incoming email from a US customer (tone: angry, confused, or polite) about an order, billing, account, or service issue. Populate customerName, customerTone, customerSubject, customerEmail (4-6 realistic sentences), issueCategory, title, instructions.
- "tone_lab": one plain, neutral base message (2-3 sentences) about a realistic work/service situation that he will rewrite in 3 registers (casual to a friend, professional to a manager, empathetic to an upset customer). Populate baseMessage, title, instructions.
- "essay": a genuinely debatable, abstract topic in society, technology, education, work, or ethics (NEVER daily life, routines, or hobbies). Populate essayTopic, essayDomain, title, instructions.

Never repeat any of the recent scenario titles provided in the prompt. Be concrete, realistic, and culturally accurate for US workplace/CX communication.`,
    temperature: 0.75,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        kind: {
          type: Type.STRING,
          enum: ['email', 'cx_email', 'tone_lab', 'essay'],
        },
        title: {
          type: Type.STRING,
          description: 'Short distinct scenario title (4-9 words).',
        },
        instructions: {
          type: Type.STRING,
          description: 'Clear 1-2 sentence prompt telling him exactly what to write.',
        },
        recipientName: { type: Type.STRING },
        relationship: { type: Type.STRING },
        situation: { type: Type.STRING },
        goal: { type: Type.STRING },
        customerName: { type: Type.STRING },
        customerTone: { type: Type.STRING, enum: ['angry', 'confused', 'polite'] },
        customerSubject: { type: Type.STRING },
        customerEmail: { type: Type.STRING },
        issueCategory: { type: Type.STRING },
        baseMessage: { type: Type.STRING },
        essayTopic: { type: Type.STRING },
        essayDomain: { type: Type.STRING },
      },
      required: ['kind', 'title', 'instructions'],
    } satisfies Schema,
    validate: (data: unknown): data is GeneratedTaskScenario => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      return (
        typeof d.kind === 'string' &&
        typeof d.title === 'string' &&
        typeof d.instructions === 'string'
      );
    },
  } satisfies PromptSpec<GeneratedTaskScenario>,

  flowAnalyze: {
    task: 'flow_analyze',
    systemInstruction: `You are a strict, precise American English writing coach analyzing a timed Flow Mode rapid-write (no backspace allowed, written directly without editing) by an Urdu-speaking learner.

Rules:
- Identify real grammar, article, Urdu calque, preposition, tense/aspect, word-choice, collocation, word-order, subject-verb, or mechanics errors. Ignore obvious single-character raw typing slips caused purely by disabled backspace unless they reflect a real grammar/word-form error.
- For each error:
  - "original": the exact flawed phrase or clause from his text.
  - "sentence": the full sentence from his text containing that error (so it can be drilled later in Error Gym).
  - "corrected": the natural American English fix for that sentence or phrase.
  - "type": strictly one of articles, calques, prepositions, tense_aspect, word_choice, collocations, word_order, sv_agreement, mechanics, register_tone, self_undermining.
  - "explanation": plain English, 15 words or fewer.
  - "severity": "major" or "minor".
  - "l1Transfer": true if driven by Urdu L1 transfer.
- Cap at the 8 most important errors if the text is long.
- "note": one short coaching sentence (<= 20 words) summarizing the main pattern noticed in his rapid-write.`,
    temperature: 0.2,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        errors: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              original: { type: Type.STRING },
              sentence: { type: Type.STRING },
              corrected: { type: Type.STRING },
              type: { type: Type.STRING, enum: WRITING_ERROR_TYPE_ENUM },
              explanation: { type: Type.STRING },
              severity: { type: Type.STRING, enum: ['major', 'minor'] },
              l1Transfer: { type: Type.BOOLEAN },
            },
            required: [
              'original',
              'sentence',
              'corrected',
              'type',
              'explanation',
              'severity',
              'l1Transfer',
            ],
          },
        },
        note: { type: Type.STRING },
      },
      required: ['errors', 'note'],
    } satisfies Schema,
    validate: (data: unknown): data is FlowAnalyzeResult => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      if (!Array.isArray(d.errors) || typeof d.note !== 'string') return false;
      for (const e of d.errors) {
        if (!e || typeof e !== 'object') return false;
        const obj = e as Record<string, unknown>;
        if (
          typeof obj.original !== 'string' ||
          typeof obj.corrected !== 'string' ||
          typeof obj.explanation !== 'string'
        ) {
          return false;
        }
        if (typeof obj.type !== 'string' || !ERROR_TYPE_SET.has(obj.type)) {
          obj.type = 'word_choice';
        }
        if (obj.severity !== 'major' && obj.severity !== 'minor') {
          obj.severity = 'major';
        }
        if (typeof obj.l1Transfer !== 'boolean') {
          obj.l1Transfer = false;
        }
      }
      return true;
    },
  } satisfies PromptSpec<FlowAnalyzeResult>,

  gymGenerate: {
    task: 'gym_generate',
    systemInstruction: `You create 5 concise, high-impact English writing drills for Muhammad Abdullah (19, Lahore, Pakistan; native Urdu speaker; n8n/Python AI automation builder preparing for a Customer Experience Specialist role at ibex serving US customers).

Rules:
- Generate EXACTLY 5 drills targeting this week's focus error types (provided in input).
- Mix formats across the 5 drills using these format values:
  - "fill_gap": sentence with 1-2 blanks ("___") testing articles (a/an/the/Ø), prepositions, or for/since/from. Learner writes the completed sentence or missing word(s).
  - "choose_explain": gives 2 options in brackets (e.g. present perfect vs past simple) and asks him to write the right sentence and give a 5-10 word reason.
  - "transform": direct question -> indirect question, or blunt/stiff sentence -> polite American CX/workplace version.
  - "fix_sentence": a realistic sentence containing a subtle error from his focus types to rewrite cleanly.
- Ground every single drill in his real life: US customer support chats/emails, n8n/Python automation projects, ibex job interviews, or daily life in Lahore. Never use generic textbook sentences about "John and Mary".
- Keep each "prompt" clear and self-contained (1-2 sentences). Put a short context tag (2-4 words, e.g. "US Billing Support", "n8n Client Update", "ibex Interview") in "context". Put one clean natural American English answer in "modelAnswer".`,
    temperature: 0.7,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        drills: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              errorType: { type: Type.STRING, enum: WRITING_ERROR_TYPE_ENUM },
              format: {
                type: Type.STRING,
                enum: ['fill_gap', 'choose_explain', 'transform', 'fix_sentence'],
              },
              prompt: { type: Type.STRING },
              context: { type: Type.STRING },
              modelAnswer: { type: Type.STRING },
            },
            required: ['errorType', 'format', 'prompt', 'context', 'modelAnswer'],
          },
        },
      },
      required: ['drills'],
    } satisfies Schema,
    validate: (data: unknown): data is GymGenerateResult => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      if (!Array.isArray(d.drills) || d.drills.length === 0) return false;
      const validFormats = new Set(['fill_gap', 'choose_explain', 'transform', 'fix_sentence']);
      for (const item of d.drills) {
        if (!item || typeof item !== 'object') return false;
        const obj = item as Record<string, unknown>;
        if (
          typeof obj.prompt !== 'string' ||
          typeof obj.context !== 'string' ||
          typeof obj.modelAnswer !== 'string'
        ) {
          return false;
        }
        if (typeof obj.errorType !== 'string' || !ERROR_TYPE_SET.has(obj.errorType)) {
          obj.errorType = 'word_choice';
        }
        if (typeof obj.format !== 'string' || !validFormats.has(obj.format)) {
          obj.format = 'fix_sentence';
        }
      }
      return true;
    },
  } satisfies PromptSpec<GymGenerateResult>,

  gymCheck: {
    task: 'gym_check',
    systemInstruction: `You are a strict, fair American English writing coach grading a batch of Error Gym drill answers in one call.

Rules:
- Grade every item in the input array and return one result per itemId.
- Accept ANY natural, grammatically accurate American English answer that solves the target issue — it does NOT need to match the reference/model answer word-for-word.
- Mark correct = false if:
  - the learner left it blank or basically copied the broken sentence unchanged,
  - the target error is still not fixed,
  - or the learner introduced a clear new grammar, article, preposition, or calque error.
- For "choose_explain" drills, require both the right grammatical choice AND a sensible brief reason.
- Keep "explanation" crisp and 15 words or fewer.
- Provide a clean, natural American English sentence in "modelAnswer".`,
    temperature: 0.15,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        results: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              itemId: { type: Type.STRING },
              correct: { type: Type.BOOLEAN },
              explanation: { type: Type.STRING },
              modelAnswer: { type: Type.STRING },
            },
            required: ['itemId', 'correct', 'explanation', 'modelAnswer'],
          },
        },
      },
      required: ['results'],
    } satisfies Schema,
    validate: (data: unknown): data is GymCheckResult => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      if (!Array.isArray(d.results)) return false;
      return d.results.every((item) => {
        if (!item || typeof item !== 'object') return false;
        const r = item as Record<string, unknown>;
        return (
          typeof r.itemId === 'string' &&
          typeof r.correct === 'boolean' &&
          typeof r.explanation === 'string' &&
          typeof r.modelAnswer === 'string'
        );
      });
    },
  } satisfies PromptSpec<GymCheckResult>,

  vocabCheck: {
    task: 'vocab_check',
    systemInstruction: `You are a strict, precise American English writing coach grading a batch of Vocab Forge sentences in one call.

For each item you receive: vocabId, targetPhrase, register, meaning, bookExample, and learnerSentence.

Rules:
- Check EVERY item and return one result per vocabId.
- "copiedExample": true if the learner essentially copied or barely tweaked bookExample instead of writing a new context.
- "correctUsage": true ONLY if the learner used targetPhrase (or a valid inflected form of it) accurately in meaning, grammar, and collocation, AND did NOT leave it blank or copy the example.
- "natural": true ONLY if the entire sentence sounds like natural American English (no missing articles, Urdu calques, preposition errors, or awkward register mismatch).
- "note": crisp coaching note, strictly 15 words or fewer.
- "betterSentence": a natural, realistic American English sentence using targetPhrase in a fresh context (if learner's sentence is already great, return an equally natural polished version or their sentence).`,
    temperature: 0.2,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        results: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              vocabId: { type: Type.STRING },
              correctUsage: { type: Type.BOOLEAN },
              natural: { type: Type.BOOLEAN },
              copiedExample: { type: Type.BOOLEAN },
              note: { type: Type.STRING },
              betterSentence: { type: Type.STRING },
            },
            required: [
              'vocabId',
              'correctUsage',
              'natural',
              'copiedExample',
              'note',
              'betterSentence',
            ],
          },
        },
      },
      required: ['results'],
    } satisfies Schema,
    validate: (data: unknown): data is VocabCheckResult => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      if (!Array.isArray(d.results)) return false;
      return d.results.every((item) => {
        if (!item || typeof item !== 'object') return false;
        const r = item as Record<string, unknown>;
        return (
          typeof r.vocabId === 'string' &&
          typeof r.correctUsage === 'boolean' &&
          typeof r.natural === 'boolean' &&
          typeof r.copiedExample === 'boolean' &&
          typeof r.note === 'string' &&
          typeof r.betterSentence === 'string'
        );
      });
    },
  } satisfies PromptSpec<VocabCheckResult>,
};

export const TEST_GEMINI_SAMPLE_INPUT =
  'Fix this sentence: "I will take a start on my new project from tomorrow."';
