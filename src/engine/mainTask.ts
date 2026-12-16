import { callGemini } from '../ai/gemini';
import { PROMPTS, type GeneratedTaskScenario } from '../ai/prompts';
import { getRecentScenarioTitles, getStories, type RepoScope } from '../data/repo';
import { seed } from '../data/seed';
import type {
  BuiltMainTaskType,
  DiagnosedError,
  DiagnosisResult,
  FrameworkDef,
  RewriteCheckResult,
  TaskPromptScenario,
  ToneVersionSpec,
} from '../data/types';

export const BUILT_MAIN_TASK_TYPES = new Set<BuiltMainTaskType>([
  'story_star',
  'email',
  'cx_email',
  'cx_chat',
  'tone_lab',
  'essay',
  'interview_answer',
  'ibex_final_prep',
]);

export function isMainTaskTypeBuilt(taskType: string): taskType is BuiltMainTaskType {
  return BUILT_MAIN_TASK_TYPES.has(taskType as BuiltMainTaskType);
}

export const TONE_LAB_VERSIONS: ToneVersionSpec[] = [
  {
    id: 'casual',
    label: 'Version A — Casual',
    audience: 'To a close friend',
    timeLimitSec: 5 * 60,
  },
  {
    id: 'professional',
    label: 'Version B — Professional',
    audience: 'To a manager',
    timeLimitSec: 5 * 60,
  },
  {
    id: 'empathetic',
    label: 'Version C — Empathetic',
    audience: 'To an upset customer',
    timeLimitSec: 5 * 60,
  },
];

export function getFrameworkById(id: string): FrameworkDef {
  return (
    seed.frameworks.find((f) => f.id === id) ??
    seed.frameworks[0]
  );
}

export function getMainTaskMetadata(taskType: BuiltMainTaskType): {
  timeLimitSec: number;
  targetWordsMin: number;
  targetWordsMax: number;
  frameworkId: string;
} {
  switch (taskType) {
    case 'story_star':
      return {
        timeLimitSec: 20 * 60,
        targetWordsMin: 120,
        targetWordsMax: 180,
        frameworkId: 'STAR',
      };
    case 'email':
      return {
        timeLimitSec: 12 * 60,
        targetWordsMin: 100,
        targetWordsMax: 180,
        frameworkId: 'EMAIL',
      };
    case 'cx_email':
      return {
        timeLimitSec: 10 * 60,
        targetWordsMin: 80,
        targetWordsMax: 160,
        frameworkId: 'CX',
      };
    case 'cx_chat':
      return {
        timeLimitSec: 15 * 60,
        targetWordsMin: 160,
        targetWordsMax: 360,
        frameworkId: 'CX',
      };
    case 'tone_lab':
      return {
        timeLimitSec: 5 * 60, // 5 minutes per version, 3 sequential versions
        targetWordsMin: 40,
        targetWordsMax: 100,
        frameworkId: 'CX',
      };
    case 'essay':
      return {
        timeLimitSec: 25 * 60,
        targetWordsMin: 250,
        targetWordsMax: 350,
        frameworkId: 'PEEL',
      };
    case 'interview_answer':
      return {
        timeLimitSec: 8 * 60,
        targetWordsMin: 100,
        targetWordsMax: 180,
        frameworkId: 'PREP',
      };
    case 'ibex_final_prep':
      return {
        timeLimitSec: 30 * 60,
        targetWordsMin: 10,
        targetWordsMax: 35,
        frameworkId: 'STAR',
      };
  }
}

/**
 * Generates or selects the prompt scenario for a built main task type.
 * - story_star & interview_answer read locally from Firestore stories + seed (0 AI calls).
 * - email, cx_email, tone_lab, essay call Gemini TASK_GENERATE with the last 10 scenario titles.
 */
export async function prepareMainTaskScenario(
  scope: RepoScope,
  taskType: BuiltMainTaskType
): Promise<TaskPromptScenario> {
  const meta = getMainTaskMetadata(taskType);

  if (taskType === 'story_star') {
    const storedStories = await getStories(scope);
    const byId = new Map(storedStories.map((s) => [s.id, s]));

    // Pick next story from seed.stories with no finalText yet
    let chosen = seed.stories.find((s) => {
      const doc = byId.get(s.id);
      return !doc || !doc.finalText?.trim();
    });

    // If all stories already have finalText, pick the one with fewest drafts
    if (!chosen) {
      chosen = [...seed.stories].sort((a, b) => {
        const da = byId.get(a.id)?.drafts?.length ?? 0;
        const db = byId.get(b.id)?.drafts?.length ?? 0;
        return da - db;
      })[0];
    }

    return {
      kind: 'story_star',
      title: chosen.title,
      instructions:
        'Write this project story in your own words in STAR form as you would present it to an American interviewer.',
      ...meta,
      storyId: chosen.id,
      storyFacts: chosen.facts,
      storyStar: chosen.star,
      framingRule: seed.storyFramingRule,
    };
  }

  if (taskType === 'interview_answer') {
    const storedStories = await getStories(scope);
    const byId = new Map(storedStories.map((s) => [s.id, s]));

    let chosenIdx = seed.ibexQuestions.findIndex((_, idx) => {
      const doc = byId.get(`interview_${idx}`);
      return !doc || !doc.finalText?.trim();
    });

    if (chosenIdx === -1) {
      chosenIdx = 0;
    }

    const question = seed.ibexQuestions[chosenIdx];
    return {
      kind: 'interview_answer',
      title: `ibex Interview Question #${chosenIdx + 1}`,
      instructions:
        'Write the exact spoken answer you would deliver out loud to an ibex interviewer using PREP or STAR structure.',
      ...meta,
      interviewIndex: chosenIdx,
      interviewQuestion: question,
      framingRule: seed.storyFramingRule,
    };
  }

  // Gemini-generated scenario: email | cx_email | tone_lab | essay
  const recentTitles = await getRecentScenarioTitles(scope, 10);
  const userContent = JSON.stringify({
    kind: taskType,
    recentScenarioTitlesToAvoid: recentTitles,
    learnerContext: {
      name: seed.profile.name,
      targetVariety: seed.profile.targetVariety,
      targetRole: 'Customer Experience Specialist at ibex (US customers, voice + chat)',
      background: 'AI automation workflows (n8n, Python, Gemini API)',
    },
  });

  const generated = await callGemini<GeneratedTaskScenario>({
    task: PROMPTS.taskGenerate.task,
    systemInstruction: PROMPTS.taskGenerate.systemInstruction,
    userContent,
    responseSchema: PROMPTS.taskGenerate.responseSchema,
    temperature: PROMPTS.taskGenerate.temperature,
    validate: PROMPTS.taskGenerate.validate,
  });

  return {
    kind: taskType,
    title: generated.title,
    instructions: generated.instructions,
    ...meta,
    recipientName: generated.recipientName,
    relationship: generated.relationship,
    situation: generated.situation,
    goal: generated.goal,
    customerName: generated.customerName,
    customerTone: generated.customerTone,
    customerSubject: generated.customerSubject,
    customerEmail: generated.customerEmail,
    issueCategory: generated.issueCategory,
    baseMessage: generated.baseMessage,
    toneVersions: taskType === 'tone_lab' ? TONE_LAB_VERSIONS : undefined,
    essayTopic: generated.essayTopic,
    essayDomain: generated.essayDomain,
    requiresTitle: taskType === 'essay',
  };
}

function selectRelevantVocabSample(taskType: BuiltMainTaskType): string[] {
  const priority = seed.vocab.filter((v) => v.priority).map((v) => v.p);
  const cx =
    taskType === 'cx_email' || taskType === 'tone_lab'
      ? seed.vocab.filter((v) => v.ch === 0 && v.cat).slice(0, 18).map((v) => v.p)
      : [];
  const pro = seed.vocab
    .filter((v) => v.r === 'professional' && v.ch > 0 && !v.p.includes('→'))
    .slice(0, 24)
    .map((v) => v.p);

  return Array.from(new Set([...priority, ...cx, ...pro])).slice(0, 45);
}

export async function runDiagnosis(params: {
  scenario: TaskPromptScenario;
  text: string;
  focusErrorIds: string[];
}): Promise<DiagnosisResult> {
  const { scenario, text, focusErrorIds } = params;
  const framework = getFrameworkById(scenario.frameworkId);

  const userContent = JSON.stringify(
    {
      taskType: scenario.kind,
      taskPrompt: {
        title: scenario.title,
        instructions: scenario.instructions,
        recipientName: scenario.recipientName,
        relationship: scenario.relationship,
        situation: scenario.situation,
        goal: scenario.goal,
        customerName: scenario.customerName,
        customerTone: scenario.customerTone,
        customerSubject: scenario.customerSubject,
        customerEmail: scenario.customerEmail,
        baseMessage: scenario.baseMessage,
        essayTopic: scenario.essayTopic,
        interviewQuestion: scenario.interviewQuestion,
        storyFramingRule: scenario.framingRule,
      },
      targetLengthWords: `${scenario.targetWordsMin}-${scenario.targetWordsMax}`,
      framework: {
        id: framework.id,
        name: framework.name,
        parts: framework.parts,
      },
      weekFocusErrorTypes: focusErrorIds,
      preferredVocabForUpgrades: selectRelevantVocabSample(scenario.kind),
      learnerText: text,
    },
    null,
    2
  );

  const raw = await callGemini<DiagnosisResult>({
    task: PROMPTS.diagnose.task,
    systemInstruction: PROMPTS.diagnose.systemInstruction,
    userContent,
    responseSchema: PROMPTS.diagnose.responseSchema,
    temperature: PROMPTS.diagnose.temperature,
    validate: PROMPTS.diagnose.validate,
  });

  // Ensure wordCount & errorsPer100Words are objectively measured from the actual submitted text
  const measuredWords = text.trim() ? text.trim().split(/\s+/).length : 0;
  const measuredErrorsPer100 =
    measuredWords > 0
      ? Math.round((raw.errors.length / measuredWords) * 1000) / 10
      : 0;

  return {
    ...raw,
    score: Math.max(0, Math.min(100, Math.round(raw.score))),
    wordCount: measuredWords,
    errorsPer100Words: measuredErrorsPer100,
    strengths: raw.strengths.slice(0, 2),
    upgrades: raw.upgrades.slice(0, 3),
  };
}

export interface RewriteCheckInputItem {
  sentenceIndex: number;
  originalSentence: string;
  errorsFound: Pick<DiagnosedError, 'original' | 'corrected' | 'type' | 'explanation'>[];
  userRewrite: string;
}

export async function runRewriteCheck(
  items: RewriteCheckInputItem[]
): Promise<RewriteCheckResult> {
  const userContent = JSON.stringify({ items }, null, 2);
  return callGemini<RewriteCheckResult>({
    task: PROMPTS.rewriteCheck.task,
    systemInstruction: PROMPTS.rewriteCheck.systemInstruction,
    userContent,
    responseSchema: PROMPTS.rewriteCheck.responseSchema,
    temperature: PROMPTS.rewriteCheck.temperature,
    validate: PROMPTS.rewriteCheck.validate,
  });
}
