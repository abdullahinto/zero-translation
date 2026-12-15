import { Type, type Schema } from '@google/genai';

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
};

export const TEST_GEMINI_SAMPLE_INPUT =
  'Fix this sentence: "I will take a start on my new project from tomorrow."';
