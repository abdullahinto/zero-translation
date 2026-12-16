import { Type, type Schema } from '@google/genai';
import type {
  CxChatCustomerReply,
  CxChatEvaluation,
  CxChatScenario,
  DiagnosisResult,
  ErrorTypeId,
  FlowAnalyzeResult,
  GymCheckResult,
  GymGenerateResult,
  MockErrorCorrectionGenerateResult,
  MockEvaluationResult,
  RewriteCheckResult,
  SpeakingExtractResult,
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

const SPEAKING_ERROR_TYPE_ENUM: ErrorTypeId[] = [
  ...WRITING_ERROR_TYPE_ENUM,
  'disfluency',
];
const SPEAKING_ERROR_TYPE_SET = new Set<string>(SPEAKING_ERROR_TYPE_ENUM);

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

  cxScenario: {
    task: 'cx_scenario',
    systemInstruction: `You design realistic US Customer Experience live-chat training scenarios for a candidate preparing to work as a Customer Experience Specialist at ibex (serving American customers).

Rules:
- Vary the companyType, issue, mood, customer name, and US state so no scenario resembles the recent scenarios provided.
- companyType MUST be one of: "online retailer", "telecom", "subscription app", "airline", "bank card".
- issue MUST be one of: "billing error", "late delivery", "locked account", "refund request", "technical problem", "cancellation".
- mood MUST be one of: "angry", "confused", "rushed", "polite but firm", "sarcastic".
- "companyName": a realistic fictional US brand name matching companyType (e.g., "Northstar Wireless", "ClearCart", "PeakStream").
- "hiddenFacts": 4-5 concrete internal CRM facts the agent only sees after clicking "Look up" (e.g., exact order/account number, charge/shipment dates, dollar amount, exact company policy limit or exception threshold).
- "idealResolution": 1-2 sentences stating what a great support agent should actually do using those hidden facts.
- "openingMessage": the customer's realistic first live-chat message (2-4 natural American sentences matching their mood, NOT giving away all the hidden CRM facts yet).`,
    temperature: 0.85,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'Short distinct scenario title (4-8 words).' },
        customerFirstName: { type: Type.STRING },
        usState: { type: Type.STRING },
        companyType: {
          type: Type.STRING,
          enum: ['online retailer', 'telecom', 'subscription app', 'airline', 'bank card'],
        },
        companyName: { type: Type.STRING },
        issue: {
          type: Type.STRING,
          enum: [
            'billing error',
            'late delivery',
            'locked account',
            'refund request',
            'technical problem',
            'cancellation',
          ],
        },
        mood: {
          type: Type.STRING,
          enum: ['angry', 'confused', 'rushed', 'polite but firm', 'sarcastic'],
        },
        hiddenFacts: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
        idealResolution: { type: Type.STRING },
        openingMessage: { type: Type.STRING },
      },
      required: [
        'title',
        'customerFirstName',
        'usState',
        'companyType',
        'companyName',
        'issue',
        'mood',
        'hiddenFacts',
        'idealResolution',
        'openingMessage',
      ],
    } satisfies Schema,
    validate: (data: unknown): data is CxChatScenario => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      return (
        typeof d.title === 'string' &&
        typeof d.customerFirstName === 'string' &&
        typeof d.usState === 'string' &&
        typeof d.companyType === 'string' &&
        typeof d.companyName === 'string' &&
        typeof d.issue === 'string' &&
        typeof d.mood === 'string' &&
        Array.isArray(d.hiddenFacts) &&
        typeof d.idealResolution === 'string' &&
        typeof d.openingMessage === 'string'
      );
    },
  } satisfies PromptSpec<CxChatScenario>,

  cxCustomer: {
    task: 'cx_customer',
    systemInstruction: `You are roleplaying a realistic American customer in a live support chat. Stay 100% in character — NEVER break character or give coaching tips.

Behavioral rules:
- React naturally to the agent's latest message:
  - Calm down and become cooperative when the agent shows genuine empathy, takes ownership, and gives concrete next steps or verified details.
  - Push back or escalate if the agent is vague, robotic, defensive, blames policy coldly, or ignores your question.
  - If timeoutsSoFar >= 2, demand to speak to a supervisor and set askedForSupervisor = true.
  - On turn 8 (final customer message before the agent's closing reply), steer naturally toward either confirming the resolution or demanding a clear final answer/confirmation.
- Keep "message" concise and realistic for live chat (1-3 natural American sentences).
- Maintain "updatedSummary": a compact rolling summary (<= 70 words) of what has happened so far in the chat so future turns stay coherent without needing the whole transcript.`,
    temperature: 0.7,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        message: { type: Type.STRING },
        moodNow: { type: Type.STRING },
        updatedSummary: { type: Type.STRING },
        askedForSupervisor: { type: Type.BOOLEAN },
      },
      required: ['message', 'moodNow', 'updatedSummary', 'askedForSupervisor'],
    } satisfies Schema,
    validate: (data: unknown): data is CxChatCustomerReply => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      return (
        typeof d.message === 'string' &&
        typeof d.moodNow === 'string' &&
        typeof d.updatedSummary === 'string' &&
        typeof d.askedForSupervisor === 'boolean'
      );
    },
  } satisfies PromptSpec<CxChatCustomerReply>,

  cxEvaluate: {
    task: 'cx_evaluate',
    systemInstruction: `You are a strict ibex US Customer Experience QA evaluator and American English writing coach grading an 8-turn live support chat by an Urdu-speaking trainee (receptive C1, productive B1+).

Rules:
- Score all 6 dimensions from 0 to 10: empathy, ownership, clarity, accuracy (English grammar/phrasing), resolution (did he actually solve the issue accurately against hiddenFacts & idealResolution?), tone (natural American CX register — warm, concise, not stiff or robotic).
- Compute "overall" (0-100) consistent with the 6 scores and any timeouts.
- Set "resolved" to true ONLY if the customer's issue was genuinely resolved or given a concrete verified next step matching policy.
- "errors": flag real English grammar, article, Urdu calque, preposition, tense/aspect, word-choice, collocation, word-order, subject-verb, mechanics, register_tone, or self_undermining errors ONLY from the agent's replies (ignore timed-out empty turns). Include exact "original" substring, natural "corrected" substring, "type", plain-English "explanation" (<= 15 words), "severity", "l1Transfer", and 0-based "turnIndex" (0..7 matching the agent's turn).
- "bestReply": { turnIndex, why } for his strongest agent reply.
- "worstReply": { turnIndex, why, betterVersion } for his weakest agent reply (with a clean, natural American CX rewrite in betterVersion).
- "weakestReplies": EXACTLY 2 distinct agent turns (0-based turnIndex) that need rewriting the most (put worstReply first, then the 2nd weakest reply), each with "why" (<= 20 words) and "betterVersion" (a natural American CX reply he will compare against after self-rewriting).
- "cxFrameworkCheck": inspect which of the 6 CX steps ["Acknowledge", "Empathize", "Own it", "Resolve", "Confirm", "Close"] appeared in his replies ("present") and which were missed ("missing"), plus a 1-sentence "note".`,
    temperature: 0.2,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        scores: {
          type: Type.OBJECT,
          properties: {
            empathy: { type: Type.NUMBER },
            ownership: { type: Type.NUMBER },
            clarity: { type: Type.NUMBER },
            accuracy: { type: Type.NUMBER },
            resolution: { type: Type.NUMBER },
            tone: { type: Type.NUMBER },
          },
          required: ['empathy', 'ownership', 'clarity', 'accuracy', 'resolution', 'tone'],
        },
        overall: { type: Type.NUMBER },
        resolved: { type: Type.BOOLEAN },
        timeouts: { type: Type.INTEGER },
        avgReplySeconds: { type: Type.NUMBER },
        wpm: { type: Type.NUMBER },
        errors: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              original: { type: Type.STRING },
              corrected: { type: Type.STRING },
              type: { type: Type.STRING, enum: WRITING_ERROR_TYPE_ENUM },
              explanation: { type: Type.STRING },
              severity: { type: Type.STRING, enum: ['major', 'minor'] },
              l1Transfer: { type: Type.BOOLEAN },
              turnIndex: { type: Type.INTEGER },
            },
            required: [
              'original',
              'corrected',
              'type',
              'explanation',
              'severity',
              'l1Transfer',
              'turnIndex',
            ],
          },
        },
        bestReply: {
          type: Type.OBJECT,
          properties: {
            turnIndex: { type: Type.INTEGER },
            why: { type: Type.STRING },
          },
          required: ['turnIndex', 'why'],
        },
        worstReply: {
          type: Type.OBJECT,
          properties: {
            turnIndex: { type: Type.INTEGER },
            why: { type: Type.STRING },
            betterVersion: { type: Type.STRING },
          },
          required: ['turnIndex', 'why', 'betterVersion'],
        },
        weakestReplies: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              turnIndex: { type: Type.INTEGER },
              why: { type: Type.STRING },
              betterVersion: { type: Type.STRING },
            },
            required: ['turnIndex', 'why', 'betterVersion'],
          },
        },
        cxFrameworkCheck: {
          type: Type.OBJECT,
          properties: {
            present: { type: Type.ARRAY, items: { type: Type.STRING } },
            missing: { type: Type.ARRAY, items: { type: Type.STRING } },
            note: { type: Type.STRING },
          },
          required: ['present', 'missing', 'note'],
        },
      },
      required: [
        'scores',
        'overall',
        'resolved',
        'timeouts',
        'avgReplySeconds',
        'wpm',
        'errors',
        'bestReply',
        'worstReply',
        'weakestReplies',
        'cxFrameworkCheck',
      ],
    } satisfies Schema,
    validate: (data: unknown): data is CxChatEvaluation => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      if (
        !d.scores ||
        typeof d.scores !== 'object' ||
        typeof d.overall !== 'number' ||
        typeof d.resolved !== 'boolean' ||
        !Array.isArray(d.errors) ||
        !d.bestReply ||
        !d.worstReply ||
        !Array.isArray(d.weakestReplies) ||
        !d.cxFrameworkCheck
      ) {
        return false;
      }
      for (const e of d.errors) {
        if (!e || typeof e !== 'object') return false;
        const obj = e as Record<string, unknown>;
        if (typeof obj.type !== 'string' || !ERROR_TYPE_SET.has(obj.type)) {
          obj.type = 'word_choice';
        }
        if (obj.severity !== 'major' && obj.severity !== 'minor') {
          obj.severity = 'major';
        }
      }
      return true;
    },
  } satisfies PromptSpec<CxChatEvaluation>,

  speakingExtract: {
    task: 'speaking_extract',
    systemInstruction: `You are an American English speaking & writing coach analyzing a real spoken English transcript from Muhammad Abdullah (native Urdu speaker in Lahore).

Rules:
- Read ONLY Abdullah's spoken lines (labeled "Me:", "User:", "You:", "Abdullah:", or clearly distinguished from the AI/partner). NEVER extract errors from the AI tutor or speaking partner's lines.
- If the transcript has NO speaker labels and mixes two speakers so you cannot tell which lines are Abdullah's, set "needsSpeakerLabels": true and return empty arrays.
- Otherwise set "needsSpeakerLabels": false and extract his real spoken mistakes (up to 10 most impactful):
  - Include standard types (articles, calques, prepositions, tense_aspect, word_choice, collocations, word_order, sv_agreement, mechanics, register_tone, self_undermining) PLUS "disfluency" for noticeable fillers (um, uh, like, you know), mid-clause restarts, and false starts.
  - For each error provide: "original" (flawed phrase), "sentence" (full spoken sentence for Error Gym drilling), "corrected" (natural American spoken English), "type", "explanation" (<= 15 words), "severity", "l1Transfer".
- Count his fillers/restarts in "fillerCount" and estimate "fillersPerMinute" using the provided speaking minutes.
- Provide "topPatterns": exactly 3 concise recurring patterns observed in this session (or fewer if transcript is very clean).
- Provide "drillSentences": exactly 3 drill pairs { broken, target, focus } built directly from his own mistakes in this transcript so he can rehearse them out loud.`,
    temperature: 0.2,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        needsSpeakerLabels: { type: Type.BOOLEAN },
        errors: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              original: { type: Type.STRING },
              sentence: { type: Type.STRING },
              corrected: { type: Type.STRING },
              type: { type: Type.STRING, enum: SPEAKING_ERROR_TYPE_ENUM },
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
        fillerCount: { type: Type.INTEGER },
        fillersPerMinute: { type: Type.NUMBER },
        topPatterns: { type: Type.ARRAY, items: { type: Type.STRING } },
        drillSentences: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              broken: { type: Type.STRING },
              target: { type: Type.STRING },
              focus: { type: Type.STRING },
            },
            required: ['broken', 'target', 'focus'],
          },
        },
      },
      required: [
        'needsSpeakerLabels',
        'errors',
        'fillerCount',
        'fillersPerMinute',
        'topPatterns',
        'drillSentences',
      ],
    } satisfies Schema,
    validate: (data: unknown): data is SpeakingExtractResult => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      if (
        typeof d.needsSpeakerLabels !== 'boolean' ||
        !Array.isArray(d.errors) ||
        typeof d.fillerCount !== 'number' ||
        typeof d.fillersPerMinute !== 'number' ||
        !Array.isArray(d.topPatterns) ||
        !Array.isArray(d.drillSentences)
      ) {
        return false;
      }
      for (const e of d.errors) {
        if (!e || typeof e !== 'object') return false;
        const obj = e as Record<string, unknown>;
        if (typeof obj.type !== 'string' || !SPEAKING_ERROR_TYPE_SET.has(obj.type)) {
          obj.type = 'word_choice';
        }
        if (obj.severity !== 'major' && obj.severity !== 'minor') {
          obj.severity = 'major';
        }
      }
      return true;
    },
  } satisfies PromptSpec<SpeakingExtractResult>,

  mockErrorCorrectionGenerate: {
    task: 'mock_ec_generate',
    systemInstruction: `You create Section 1 (Error Correction, 15 sentences) of a timed English writing exam for Muhammad Abdullah (19, Lahore; native Urdu speaker; preparing for US Customer Experience Specialist at ibex).

Rules:
- Generate EXACTLY 15 realistic workplace, customer support, interview, or technology sentences (12-24 words each).
- Make 11 or 12 sentences contain ONE realistic error heavily weighted toward his top error types provided in the input (especially articles, Urdu calques, prepositions incl. for/since/from, tense/aspect, word choice, collocations, indirect question word order). Set "isCorrect": false, "corrected": full corrected sentence, "errorType": matching fixed error type ID, "explanation": concise 12-word rule.
- Make 3 or 4 sentences ALREADY clean, natural American English with NO errors. Set "isCorrect": true, "corrected": exact same sentence, "errorType": "mechanics", "explanation": "Already natural, grammatically accurate American English."
- Shuffle the correct sentences naturally among the flawed sentences so they are unpredictable.
- Use sequential IDs "ec_1" through "ec_15".`,
    temperature: 0.65,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              sentence: { type: Type.STRING },
              isCorrect: { type: Type.BOOLEAN },
              corrected: { type: Type.STRING },
              errorType: { type: Type.STRING, enum: WRITING_ERROR_TYPE_ENUM },
              explanation: { type: Type.STRING },
            },
            required: ['id', 'sentence', 'isCorrect', 'corrected', 'errorType', 'explanation'],
          },
        },
      },
      required: ['items'],
    } satisfies Schema,
    validate: (data: unknown): data is MockErrorCorrectionGenerateResult => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      if (!Array.isArray(d.items) || d.items.length < 10) return false;
      for (const item of d.items) {
        if (!item || typeof item !== 'object') return false;
        const obj = item as Record<string, unknown>;
        if (
          typeof obj.id !== 'string' ||
          typeof obj.sentence !== 'string' ||
          typeof obj.isCorrect !== 'boolean' ||
          typeof obj.corrected !== 'string' ||
          typeof obj.explanation !== 'string'
        ) {
          return false;
        }
        if (typeof obj.errorType !== 'string' || !ERROR_TYPE_SET.has(obj.errorType)) {
          obj.errorType = 'word_choice';
        }
      }
      return true;
    },
  } satisfies PromptSpec<MockErrorCorrectionGenerateResult>,

  mockEvaluate: {
    task: 'mock_evaluate',
    systemInstruction: `You are a strict, fair American English examiner grading a complete timed Zero Translation exam for Muhammad Abdullah (Urdu L1, target American English, ibex US Customer Experience Specialist candidate).

You will receive all completed exam sections in one JSON payload:
- Section 1: 15-item Error Correction (each item has sentence, isCorrect, reference corrected sentence, and his answer: markedCorrect or rewrite).
- Section 2: 6-turn US CX Live Chat (scenario, hiddenFacts, idealResolution, turns, measured timeouts and avgReplySeconds).
- Section 3: Timed Professional Email (scenario + his email).
- Section 4: Timed PEEL Essay (topic, title, his essay, target 200-300 words).
- If isFullRetest === true, ALSO:
  - Section 5: 10-item Productive Vocabulary Test (target phrase, meaning, book example, his sentence — reject copied examples or wrong collocations).
  - Section 6: 5-min Flow Mode rapid-write (no backspace; measured WPM and freezes).

Scoring rules:
- Score each present section from 0 to 100 in "sectionScores" (set vocab and flow to null when isFullRetest is false).
- Compute "overallScore" (0-100) as a fair weighted average of present sections.
- Count exact correct items out of 15 in "errorCorrectionCorrectCount" (accept any natural American English fix for flawed items; for already-correct items require markedCorrect=true or an equally natural rewrite).
- When isFullRetest is true, count exact passing vocab sentences out of 10 in "vocabPassedCount" (must use the target phrase naturally and not copy the example).
- Extract up to 20 of the clearest real writing errors across cx_chat, email, essay, vocab, and flow into "errors" (with original, sentence, corrected, type from fixed taxonomy, explanation <= 15 words, section, l1Transfer).
- Compute "combinedErrorsPer100Words" and "articleErrorsPer100Words" accurately across his produced prose (CX chat + email + essay + flow).
- Return up to 5 "topErrorPatterns" ordered by frequency: { type, count, summary (<= 16 words) }.
- Provide a crisp 1-2 sentence diagnostic note per section in "sectionNotes".
- ONLY when isFullRetest is true, populate "cefrBySkill" with 6 entries covering:
  1. "Professional Writing (Email)"
  2. "Argument Writing (PEEL Essay)"
  3. "Grammar Accuracy"
  4. "Productive Vocabulary"
  5. "CX Chat & Register"
  6. "Rapid English Fluency (Flow)"
  Each entry must give a realistic CEFR band (e.g. "B1+", "B2", "B2+", "C1") and concise evidence quoting or citing his actual exam performance.`,
    temperature: 0.2,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        sectionScores: {
          type: Type.OBJECT,
          properties: {
            errorCorrection: { type: Type.NUMBER },
            cxChat: { type: Type.NUMBER },
            email: { type: Type.NUMBER },
            essay: { type: Type.NUMBER },
            vocab: { type: Type.NUMBER, nullable: true },
            flow: { type: Type.NUMBER, nullable: true },
          },
          required: ['errorCorrection', 'cxChat', 'email', 'essay'],
        },
        overallScore: { type: Type.NUMBER },
        combinedErrorsPer100Words: { type: Type.NUMBER },
        articleErrorsPer100Words: { type: Type.NUMBER },
        errorCorrectionCorrectCount: { type: Type.INTEGER },
        cxChatAvgReplySeconds: { type: Type.NUMBER },
        cxChatTimeouts: { type: Type.INTEGER },
        flowWpm: { type: Type.NUMBER, nullable: true },
        flowFreezes: { type: Type.INTEGER, nullable: true },
        vocabPassedCount: { type: Type.INTEGER, nullable: true },
        totalWordsWritten: { type: Type.INTEGER },
        topErrorPatterns: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              type: { type: Type.STRING, enum: WRITING_ERROR_TYPE_ENUM },
              count: { type: Type.INTEGER },
              summary: { type: Type.STRING },
            },
            required: ['type', 'count', 'summary'],
          },
        },
        sectionNotes: {
          type: Type.OBJECT,
          properties: {
            errorCorrection: { type: Type.STRING },
            cxChat: { type: Type.STRING },
            email: { type: Type.STRING },
            essay: { type: Type.STRING },
            vocab: { type: Type.STRING },
            flow: { type: Type.STRING },
          },
          required: ['errorCorrection', 'cxChat', 'email', 'essay'],
        },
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
              section: {
                type: Type.STRING,
                enum: ['error_correction', 'cx_chat', 'email', 'essay', 'vocab', 'flow'],
              },
              l1Transfer: { type: Type.BOOLEAN },
            },
            required: [
              'original',
              'sentence',
              'corrected',
              'type',
              'explanation',
              'section',
              'l1Transfer',
            ],
          },
        },
        cefrBySkill: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              skill: { type: Type.STRING },
              cefr: { type: Type.STRING },
              evidence: { type: Type.STRING },
            },
            required: ['skill', 'cefr', 'evidence'],
          },
        },
      },
      required: [
        'sectionScores',
        'overallScore',
        'combinedErrorsPer100Words',
        'articleErrorsPer100Words',
        'errorCorrectionCorrectCount',
        'cxChatAvgReplySeconds',
        'cxChatTimeouts',
        'totalWordsWritten',
        'topErrorPatterns',
        'sectionNotes',
        'errors',
      ],
    } satisfies Schema,
    validate: (data: unknown): data is MockEvaluationResult => {
      if (!data || typeof data !== 'object') return false;
      const d = data as Record<string, unknown>;
      if (
        !d.sectionScores ||
        typeof d.sectionScores !== 'object' ||
        typeof d.overallScore !== 'number' ||
        typeof d.combinedErrorsPer100Words !== 'number' ||
        typeof d.errorCorrectionCorrectCount !== 'number' ||
        !Array.isArray(d.topErrorPatterns) ||
        !Array.isArray(d.errors) ||
        !d.sectionNotes ||
        typeof d.sectionNotes !== 'object'
      ) {
        return false;
      }
      for (const p of d.topErrorPatterns) {
        if (!p || typeof p !== 'object') return false;
        const po = p as Record<string, unknown>;
        if (typeof po.type !== 'string' || !ERROR_TYPE_SET.has(po.type)) {
          po.type = 'word_choice';
        }
      }
      for (const e of d.errors) {
        if (!e || typeof e !== 'object') return false;
        const eo = e as Record<string, unknown>;
        if (typeof eo.type !== 'string' || !ERROR_TYPE_SET.has(eo.type)) {
          eo.type = 'word_choice';
        }
      }
      return true;
    },
  } satisfies PromptSpec<MockEvaluationResult>,
};

export const TEST_GEMINI_SAMPLE_INPUT =
  'Fix this sentence: "I will take a start on my new project from tomorrow."';
