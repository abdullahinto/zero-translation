// ============================================================================
// Seed Data Types (matching src/data/seed.json)
// ============================================================================

export type MilestoneType = 'weekly_mock' | 'ibex_walk_in' | 'full_retest';

export interface Milestone {
  day: number;
  type: MilestoneType;
}

export interface SeedProfile {
  name: string;
  l1: string;
  targetVariety: string;
  timezone: string;
  dayBoundaryHour: number;
  sprintStartDate: string | null;
  programLengthDays: number;
  sprintLengthDays: number;
  dailyWritingMinutes: number;
  dailySpeakingMinutes: number;
  goals: string[];
  milestones: Milestone[];
}

export interface BaselineScores {
  reading: [string, number];
  vocabReceptive: [string, number];
  vocabProductive: [string, number];
  grammar: [string, number];
  writingProfessional: [string, number];
  writingArgument: [string, number];
  speakingFluency: [string, number];
  speakingAccuracy: [string, number];
  speakingStructure: [string, number];
  register: [string, number];
  thinkingInEnglish: [string, number];
}

export interface SeedBaseline {
  date: string;
  chatgptExam: {
    overall: string;
    receptive: string;
    productive: string;
    scores: BaselineScores;
    metrics: {
      rapidWriteWpm: number;
      essayErrorsPer100Words: number;
      fillersPerMinute: number;
      retellRecallPct: number;
      grammarErrorCorrection: string;
      productiveVocab: string;
      collocations: string;
    };
  };
  efset: {
    overall: [number, string];
    reading: [number, string];
    listening: [number, string];
    writing: [number, string];
    speaking: [number, string];
  };
  pronunciation: string[];
  day30Targets: {
    errorsPer100Words: number;
    articleErrorsPer100Words: number;
    fillersPerMinute: number;
    rapidWriteWpm: number;
  };
}

export type ErrorTypeId =
  | 'articles'
  | 'calques'
  | 'prepositions'
  | 'tense_aspect'
  | 'word_choice'
  | 'collocations'
  | 'word_order'
  | 'sv_agreement'
  | 'mechanics'
  | 'register_tone'
  | 'self_undermining'
  | 'disfluency';

export interface ErrorTypeDef {
  id: ErrorTypeId;
  label: string;
  l1Transfer: boolean;
  priority: number;
  speakingOnly?: boolean;
  description: string;
  examples: [string, string][];
}

export interface FrameworkDef {
  id: string;
  name: string;
  parts: string[];
  useFor: string;
}

export interface SeedStory {
  id: string;
  title: string;
  type: string;
  facts: string[];
  star: {
    S: string;
    T: string;
    A: string;
    R: string;
  };
}

export type DailyBlockId =
  | 'flow'
  | 'gym'
  | 'vocab'
  | 'main'
  | 'speaking_import'
  | 'close'
  | 'mock';

export interface DailyBlockDef {
  id: DailyBlockId;
  name: string;
  minutes: number;
}

export interface SprintWeekDef {
  week: number;
  days: [number, number];
  theme: string;
  focusErrors: string[];
  mainTasks: string[];
}

export type PhaseName = 'Sprint' | 'Fluency Engine' | 'Polish';

export interface PhaseDef {
  phase: PhaseName;
  days: [number, number];
  source: string;
  mainTaskRotation?: string[];
}

export interface SeedCurriculum {
  dailyBlocks: DailyBlockDef[];
  sprintWeeks: SprintWeekDef[];
  phases: PhaseDef[];
}

export interface CalqueItem {
  id: string;
  wrong: string;
  right: string;
  why: string;
}

export interface VocabItem {
  id: string;
  p: string;
  r: 'everyday' | 'professional' | 'advanced';
  m: string;
  ex: string;
  ch: number;
  th: string;
  note?: string;
  cat?: string;
  priority?: boolean;
}

export interface SeedData {
  version: number;
  profile: SeedProfile;
  baseline: SeedBaseline;
  errorTypes: ErrorTypeDef[];
  personalCalques: [string, string][];
  frameworks: FrameworkDef[];
  stories: SeedStory[];
  storyFramingRule: string;
  ibexQuestions: string[];
  curriculum: SeedCurriculum;
  calqueBank: CalqueItem[];
  vocab: VocabItem[];
}

// ============================================================================
// Firestore Document Models (under users/{uid}/ or users/{uid}/test/sandbox/)
// ============================================================================

export interface UserProfileDoc extends SeedProfile {
  attempt: number;
  createdAt: number; // epoch ms
}

export interface MissLogEntry {
  dayKey: string;
  programDay: number;
}

export interface PendingResetNotice {
  kind: 'sprint' | 'phase';
  phaseName: PhaseName;
  attempt: number;
  restartDay: number;
  misses: number;
  triggeredOnDayKey: string;
}

export interface UserStateDoc {
  sprintStartDate: string | null; // YYYY-MM-DD when Day 1 starts, or null if not started
  currentProgramDay: number; // 1..90
  attempt: number; // starts at 1
  streak: number;
  longestStreak: number;
  missesThisAttempt: number;
  missLog: MissLogEntry[];
  lastEvaluatedDayKey: string; // YYYY-MM-DD in Asia/Karachi (05:00 boundary)
  backlog: number[]; // remaining program days required today (empty if normal single-day or done)
  requiredToday: number[]; // snapshot of program days required on lastEvaluatedDayKey (length 1 or 2)
  completedToday: number[]; // program days completed on lastEvaluatedDayKey
  dayQuotaCompletedOn: string | null; // dayKey when all requiredToday were completed
  pendingResetNotice: PendingResetNotice | null;
}

export type BlockStatus = 'locked' | 'ready' | 'in_progress' | 'done' | 'not_built';

export interface BlockState {
  status: BlockStatus;
  startedAt: number | null;
  completedAt: number | null;
  resultRef: string | null;
}

export interface ProgramDayDoc {
  programDay: number;
  attempt: number;
  phase: PhaseName;
  mainTaskType: string;
  isDoubleLoad: boolean;
  blocks: Record<string, BlockState>;
  startedDayKey: string | null;
  completedDayKey: string | null;
}

export interface DiagnosedError {
  original: string;
  corrected: string;
  type: ErrorTypeId;
  explanation: string;
  severity: 'major' | 'minor';
  l1Transfer: boolean;
  sentenceIndex: number;
}

export interface FrameworkCheckResult {
  framework: string;
  present: string[];
  missing: string[];
  note: string;
}

export interface ToneCheckResult {
  fits: boolean;
  note: string;
}

export interface UpgradeSuggestion {
  plain: string;
  better: string;
}

export interface DiagnosisResult {
  score: number;
  cefrEstimate: string;
  wordCount: number;
  errorsPer100Words: number;
  errors: DiagnosedError[];
  sentences: string[];
  frameworkCheck: FrameworkCheckResult;
  toneCheck: ToneCheckResult;
  strengths: string[];
  upgrades: UpgradeSuggestion[];
  nativeVersion: string;
}

export interface RewriteNewError {
  original: string;
  corrected: string;
  type: string;
  explanation: string;
}

export interface RewriteCheckItemResult {
  sentenceIndex: number;
  fixed: boolean;
  newErrors: RewriteNewError[];
  note: string;
}

export interface RewriteCheckResult {
  results: RewriteCheckItemResult[];
}

export type BuiltMainTaskType =
  | 'story_star'
  | 'email'
  | 'cx_email'
  | 'cx_chat'
  | 'tone_lab'
  | 'essay'
  | 'interview_answer'
  | 'ibex_final_prep';

export interface ToneVersionSpec {
  id: 'casual' | 'professional' | 'empathetic';
  label: string;
  audience: string;
  timeLimitSec: number;
}

export interface TaskPromptScenario {
  kind: BuiltMainTaskType;
  title: string;
  instructions: string;
  timeLimitSec: number;
  targetWordsMin: number;
  targetWordsMax: number;
  frameworkId: string;
  // story_star
  storyId?: string;
  storyFacts?: string[];
  storyStar?: { S: string; T: string; A: string; R: string };
  framingRule?: string;
  // email
  recipientName?: string;
  relationship?: string;
  situation?: string;
  goal?: string;
  // cx_email
  customerName?: string;
  customerTone?: 'angry' | 'confused' | 'polite';
  customerSubject?: string;
  customerEmail?: string;
  issueCategory?: string;
  // tone_lab
  baseMessage?: string;
  toneVersions?: ToneVersionSpec[];
  // essay
  essayTopic?: string;
  essayDomain?: string;
  requiresTitle?: boolean;
  // interview_answer
  interviewIndex?: number;
  interviewQuestion?: string;
}

export type SubmissionPhase =
  | 'prompt'
  | 'writing'
  | 'diagnosing'
  | 'diagnosed'
  | 'rewriting'
  | 'native'
  | 'completed';

export interface RewriteSentenceState {
  sentenceIndex: number;
  originalSentence: string;
  attemptsUsed: number; // 0, 1, or 2
  draft: string;
  fixed: boolean;
  revealed: boolean;
  lastNote: string | null;
  lastNewErrors: RewriteNewError[];
}

export interface SubmissionDoc {
  id?: string;
  kind: string;
  programDay: number;
  attempt: number;
  dayKey?: string;
  phase?: SubmissionPhase;
  prompt: TaskPromptScenario | CxChatScenario | Record<string, unknown>;
  text: string;
  essayTitle?: string;
  // Tone lab sequential sub-timers (5 min each)
  toneStepIndex?: number;
  toneStartedAt?: (number | null)[];
  toneTexts?: string[];
  startedAt: number;
  submittedAt: number | null;
  timeLimitSec: number;
  wordCount: number;
  wpm: number;
  diagnosis: DiagnosisResult | null;
  rewriteStartedAt?: number | null;
  rewriteStates?: RewriteSentenceState[];
  rewrite: Record<number, string> | string | null;
  nativeVersion: string | null;
  score: number | null;
  errorsPer100Words?: number | null;
  savedToLogs?: boolean;
  detectedVocabIds?: string[];
  // Flow Mode fields
  flowTopicId?: string;
  flowFreezes?: number;
  flowAnalysis?: FlowAnalyzeResult | null;
  // Error Gym fields
  gymState?: GymSessionState | null;
  // Vocab Forge fields
  vocabState?: VocabSessionState | null;
  // CX Chat Simulator fields
  cxChatState?: CxChatSessionState | null;
  // Phase 5: Weekly Mock & Full Retest fields
  mockState?: MockSessionState | null;
  // Phase 5: ibex Final Prep fields
  ibexPrepState?: IbexFinalPrepState | null;
}

// ============================================================================
// Phase 4: CX Chat Simulator Types
// ============================================================================

export type CxCompanyType =
  | 'online retailer'
  | 'telecom'
  | 'subscription app'
  | 'airline'
  | 'bank card';

export type CxIssueType =
  | 'billing error'
  | 'late delivery'
  | 'locked account'
  | 'refund request'
  | 'technical problem'
  | 'cancellation';

export type CxCustomerMood =
  | 'angry'
  | 'confused'
  | 'rushed'
  | 'polite but firm'
  | 'sarcastic';

export interface CxChatScenario {
  title: string;
  customerFirstName: string;
  usState: string;
  companyType: CxCompanyType;
  companyName: string;
  issue: CxIssueType;
  mood: CxCustomerMood;
  hiddenFacts: string[];
  idealResolution: string;
  openingMessage: string;
}

export interface CxChatTurn {
  turnNumber: number; // 1..8
  customerMessage: string;
  customerMoodNow: string;
  agentReply: string;
  timedOut: boolean;
  replySeconds: number;
  lookupUsedOnTurn: boolean;
  wordCount: number;
}

export interface CxChatCustomerReply {
  message: string;
  moodNow: string;
  updatedSummary: string;
  askedForSupervisor: boolean;
}

export interface CxChatScores {
  empathy: number;
  ownership: number;
  clarity: number;
  accuracy: number;
  resolution: number;
  tone: number;
}

export interface CxChatDiagnosedError {
  original: string;
  corrected: string;
  type: ErrorTypeId;
  explanation: string;
  severity: 'major' | 'minor';
  l1Transfer: boolean;
  turnIndex: number; // 0-based index into agent turns (0..7)
}

export interface CxChatReplyHighlight {
  turnIndex: number; // 0-based
  why: string;
  betterVersion?: string;
}

export interface CxChatEvaluation {
  scores: CxChatScores;
  overall: number;
  resolved: boolean;
  timeouts: number;
  avgReplySeconds: number;
  wpm: number;
  errors: CxChatDiagnosedError[];
  bestReply: { turnIndex: number; why: string };
  worstReply: { turnIndex: number; why: string; betterVersion: string };
  weakestReplies: { turnIndex: number; why: string; betterVersion: string }[];
  cxFrameworkCheck: {
    present: string[];
    missing: string[];
    note: string;
  };
}

export interface CxChatRewriteItem {
  turnIndex: number;
  customerPrompt: string;
  originalReply: string;
  whyWeak: string;
  betterVersion: string;
  draft: string;
  attemptsUsed: number;
  fixed: boolean;
  revealed: boolean;
  lastNote: string | null;
}

export interface CxChatSessionState {
  phase: 'brief' | 'chatting' | 'evaluating' | 'evaluated' | 'rewriting' | 'native';
  scenario: CxChatScenario;
  turns: CxChatTurn[];
  currentTurnNumber: number; // 1..8
  currentCustomerMessage: string;
  currentCustomerMood: string;
  currentTurnStartedAt: number | null;
  currentTurnPenaltySec: number;
  lookupRevealed: boolean;
  rollingSummary: string;
  timeoutsCount: number;
  askedForSupervisor: boolean;
  evaluation: CxChatEvaluation | null;
  rewriteItems: CxChatRewriteItem[];
}

// ============================================================================
// Phase 4: Speaking Log Import Types
// ============================================================================

export type SpeakingTool =
  | 'ChatGPT voice'
  | 'Gemini Live'
  | 'Claude'
  | 'human partner'
  | 'other';

export interface SpeakingExtractedError {
  original: string;
  sentence: string;
  corrected: string;
  type: ErrorTypeId;
  explanation: string;
  severity: 'major' | 'minor';
  l1Transfer: boolean;
}

export interface SpeakingDrillSentence {
  broken: string;
  target: string;
  focus: string;
}

export interface SpeakingExtractResult {
  needsSpeakerLabels: boolean;
  errors: SpeakingExtractedError[];
  fillerCount: number;
  fillersPerMinute: number;
  topPatterns: string[];
  drillSentences: SpeakingDrillSentence[];
}

export interface FlowTaggedError {
  original: string;
  sentence?: string;
  corrected: string;
  type: ErrorTypeId;
  explanation: string;
  severity: 'major' | 'minor';
  l1Transfer: boolean;
}

export interface FlowAnalyzeResult {
  errors: FlowTaggedError[];
  note: string;
}

export type GymDrillFormat =
  | 'fill_gap'
  | 'choose_explain'
  | 'transform'
  | 'fix_sentence';

export interface GymItem {
  itemId: string;
  round: 1 | 2 | 3;
  errorType: ErrorTypeId;
  format: GymDrillFormat;
  prompt: string;
  context?: string;
  sourceErrorId?: string; // Round 1 Firestore error doc id
  calqueId?: string; // Round 2 calque id
  expectedAnswerHint?: string; // Stored for reference/checking, never shown before check
}

export interface GymItemCheckResult {
  itemId: string;
  correct: boolean;
  explanation: string;
  modelAnswer: string;
}

export interface GymGenerateResult {
  drills: {
    errorType: ErrorTypeId;
    format: GymDrillFormat;
    prompt: string;
    context: string;
    modelAnswer: string;
  }[];
}

export interface GymCheckResult {
  results: GymItemCheckResult[];
}

export interface GymSessionState {
  currentRound: 1 | 2 | 3 | 4; // 4 = summary
  round1Items: GymItem[];
  round2Items: GymItem[];
  round3Items: GymItem[];
  round3Generated: boolean;
  answers: Record<string, string>;
  results: Record<string, GymItemCheckResult>;
  checkedRounds: number[];
}

export interface VocabForgeItemEntry {
  vocabId: string;
  isNew: boolean;
  phrase: string;
  register: string;
  meaning: string;
  example: string;
  chapter: number;
  theme: string;
}

export interface VocabCheckItemResult {
  vocabId: string;
  correctUsage: boolean;
  natural: boolean;
  copiedExample: boolean;
  note: string;
  betterSentence: string;
}

export interface VocabCheckResult {
  results: VocabCheckItemResult[];
}

export interface VocabSessionState {
  items: VocabForgeItemEntry[];
  sentences: Record<string, string>;
  checked: boolean;
  results: Record<string, VocabCheckItemResult>;
}

export interface UserProgressDoc {
  usedFlowTopicIds: string[];
  seenCalqueIds: string[];
}

export interface ErrorLogDoc {
  id?: string;
  type: ErrorTypeId;
  original: string;
  sentence?: string;
  corrected: string;
  explanation: string;
  source: 'writing' | 'speaking' | 'gym';
  context?: string;
  flow?: boolean;
  submissionId: string | null;
  programDay: number;
  attempt?: number;
  dayKey?: string;
  createdAt: number;
  status: 'open' | 'practicing' | 'resolved';
  correctDays: string[];
  lastDrilledAt: number | null;
  nextDueAt: number | null;
}

export interface VocabUseEntry {
  dayKey: string;
  sentence: string;
  prompted: boolean;
  correct: boolean;
}

export interface VocabProgressDoc {
  status: 'new' | 'learning' | 'practicing' | 'owned';
  uses: VocabUseEntry[];
  nextDueAt: number | null;
  introducedDayKey: string;
}

export interface StoryDraftEntry {
  text: string;
  submissionId: string;
  score: number | null;
}

export interface StoryDoc {
  id: string;
  title: string;
  type: string;
  facts: string[];
  star: {
    S: string;
    T: string;
    A: string;
    R: string;
  };
  drafts: StoryDraftEntry[];
  finalText: string;
}

export interface SpeakingLogDoc {
  id?: string;
  dayKey: string;
  programDay?: number;
  minutes: number;
  partner: 'ai' | 'human';
  tool: string;
  transcript: string;
  tutorFeedback?: string;
  wordCount?: number;
  learnerWordCount?: number;
  fillerCount?: number;
  fillersPerMinute?: number;
  topPatterns?: string[];
  drillSentences?: SpeakingDrillSentence[];
  extractedErrors?: SpeakingExtractedError[];
  detectedVocabPhrases?: string[];
  extractedErrorIds: string[];
  createdAt?: number;
}

export interface DailyMetricDoc {
  dayKey: string;
  programDaysCompleted: number[];
  wordsWritten?: number;
  errorsLogged?: number;
  mainTaskScore?: number | null;
  errorsPer100Words?: number | null;
  mainTaskKind?: string | null;
  mainTaskSubmissionId?: string | null;
  flowWpm?: number | null;
  flowFreezes?: number | null;
  gymCorrect?: number | null;
  gymTotal?: number | null;
  vocabChecked?: number | null;
  vocabPassed?: number | null;
  speakingMinutes?: number;
  humanMinutes?: number;
  aiMinutes?: number;
  fillersPerMinute?: number | null;
  writingMinutes?: number;
}

// ============================================================================
// Phase 5: Weekly Mock, Day 30 Full Retest, & ibex Final Prep Types
// ============================================================================

export type MockPhase =
  | 'brief'
  | 'error_correction'
  | 'cx_chat'
  | 'email'
  | 'essay'
  | 'vocab'
  | 'flow'
  | 'evaluating'
  | 'report';

export interface MockErrorCorrectionItem {
  id: string;
  sentence: string;
  isCorrect: boolean;
  corrected: string;
  errorType: ErrorTypeId;
  explanation: string;
}

export interface MockErrorCorrectionGenerateResult {
  items: MockErrorCorrectionItem[];
}

export interface MockErrorCorrectionAnswer {
  markedCorrect: boolean;
  rewrite: string;
}

export interface MockVocabTestItem {
  vocabId: string;
  phrase: string;
  register: string;
  meaning: string;
  example: string;
}

export interface MockSectionScores {
  errorCorrection: number;
  cxChat: number;
  email: number;
  essay: number;
  vocab?: number | null;
  flow?: number | null;
}

export interface MockTopPattern {
  type: ErrorTypeId;
  count: number;
  summary: string;
}

export interface MockEvaluatedError {
  original: string;
  sentence: string;
  corrected: string;
  type: ErrorTypeId;
  explanation: string;
  section: 'error_correction' | 'cx_chat' | 'email' | 'essay' | 'vocab' | 'flow';
  l1Transfer: boolean;
}

export interface MockRetestCefrSkill {
  skill: string;
  cefr: string;
  evidence: string;
}

export interface MockEvaluationResult {
  sectionScores: MockSectionScores;
  overallScore: number;
  combinedErrorsPer100Words: number;
  articleErrorsPer100Words: number;
  topErrorPatterns: MockTopPattern[];
  errorCorrectionCorrectCount: number;
  cxChatAvgReplySeconds: number;
  cxChatTimeouts: number;
  flowWpm?: number | null;
  flowFreezes?: number | null;
  vocabPassedCount?: number | null;
  totalWordsWritten: number;
  sectionNotes: {
    errorCorrection: string;
    cxChat: string;
    email: string;
    essay: string;
    vocab?: string;
    flow?: string;
  };
  errors: MockEvaluatedError[];
  cefrBySkill?: MockRetestCefrSkill[];
}

export interface MockSessionState {
  phase: MockPhase;
  isFullRetest: boolean;
  examStartedAt: number | null;
  // Section 1: Error Correction (15 sentences, 10 min)
  ecItems: MockErrorCorrectionItem[];
  ecAnswers: Record<string, MockErrorCorrectionAnswer>;
  ecStartedAt: number | null;
  ecCompletedAt: number | null;
  // Section 2: CX Chat (6 turns)
  cxScenario: CxChatScenario | null;
  cxTurns: CxChatTurn[];
  cxCurrentTurnNumber: number;
  cxCurrentCustomerMessage: string;
  cxCurrentCustomerMood: string;
  cxCurrentTurnStartedAt: number | null;
  cxCurrentTurnPenaltySec: number;
  cxLookupRevealed: boolean;
  cxRollingSummary: string;
  cxTimeoutsCount: number;
  cxAskedForSupervisor: boolean;
  cxCompletedAt: number | null;
  // Section 3: Professional Email (10 min)
  emailScenario: TaskPromptScenario | null;
  emailText: string;
  emailStartedAt: number | null;
  emailCompletedAt: number | null;
  // Section 4: PEEL Essay (20 min, 200-300 words)
  essayScenario: TaskPromptScenario | null;
  essayTitle: string;
  essayText: string;
  essayStartedAt: number | null;
  essayCompletedAt: number | null;
  // Section 5 (Full Retest only): 10-item Productive Vocab Test (10 min)
  vocabItems: MockVocabTestItem[];
  vocabSentences: Record<string, string>;
  vocabStartedAt: number | null;
  vocabCompletedAt: number | null;
  // Section 6 (Full Retest only): 5-min Flow Mode
  flowTopicId: string | null;
  flowTopicPrompt: string | null;
  flowText: string;
  flowFreezes: number;
  flowWpm: number | null;
  flowStartedAt: number | null;
  flowCompletedAt: number | null;
  // Final Evaluation
  evaluation: MockEvaluationResult | null;
  savedMockId: string | null;
  savedToLogs: boolean;
}

export interface MockDoc {
  id?: string;
  kind: 'weekly_mock' | 'full_retest';
  programDay: number;
  attempt: number;
  dayKey: string;
  startedAt: number;
  completedAt: number;
  submissionId: string;
  evaluation: MockEvaluationResult;
  ownedVocabCount?: number;
  recentFillersPerMinute?: number | null;
}

export interface IbexFinalPrepCard {
  cardId: string;
  kind: 'story' | 'interview';
  title: string;
  subtitle?: string;
  referenceText: string;
  keyPoint: string;
  done: boolean;
}

export interface IbexFinalPrepState {
  cards: IbexFinalPrepCard[];
}

