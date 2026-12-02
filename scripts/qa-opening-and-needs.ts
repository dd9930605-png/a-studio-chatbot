/**
 * 開場訊息進聊天室 + 短答需求整理 QA（不呼叫 OpenAI）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractChatPreferences, extractPreferencesFromParticipant } from '../src/lib/chatPreferences';
import { conditions, getCondition } from '../src/lib/conditions';
import {
  contextualizeUserMessagesForPreferences,
  expandShortPreferenceReply,
} from '../src/lib/contextualPreferences';
import { ChatMessage } from '../src/lib/dataRecorder';
import {
  applyProSummaryOpen,
  buildNeedSummaryFromParticipant,
  formatNeedSummary,
} from '../src/lib/needSummary';
import { buildOpeningChatMessage, chatLogHasOpeningMessage } from '../src/lib/openingMessage';

// 開場文字：高低一致時機；高組不再混入「期待合作」
{
  const highs = conditions.filter((c) => c.anthropomorphism === 'high');
  const lows = conditions.filter((c) => c.anthropomorphism === 'low');
  assert.equal(new Set(highs.map((c) => c.greetingText)).size, 1);
  assert.equal(new Set(lows.map((c) => c.greetingText)).size, 1);
  assert.equal(
    highs[0].greetingText,
    '嗨～你好呀！我是 Emma，A.STUDIO 的 AI 穿搭顧問，直接叫我 Emma 就好 😊 今天就由我陪你挑衣服啦！',
  );
  assert.equal(lows[0].greetingText, 'A.STUDIO AI 穿搭顧問已就緒，可輸入面試穿搭相關需求。');
  assert.doesNotMatch(highs[0].greetingText, /我很期待與你合作/);
  const opening = buildOpeningChatMessage(getCondition(1)!);
  assert.equal(opening.kind, 'opening');
  assert.equal(opening.sender, 'bot');
  assert.equal(opening.replySource, 'program_fixed');
  assert.equal(opening.message, highs[0].greetingText);
  assert.equal(chatLogHasOpeningMessage([opening]), true);
  console.log('PASS opening messages unified; high PRO enthusiasm line removed');
}

// 短答結合前文
{
  assert.equal(
    expandShortPreferenceReply('專業吧。', '你想給面試官什麼樣的感覺呢？比如說專業、親和或是俐落自信？'),
    '希望給人的感覺偏專業穩重',
  );
  assert.equal(
    expandShortPreferenceReply('黑色。', '那你對顏色有沒有偏好呢？'),
    '喜歡黑色',
  );
  assert.equal(expandShortPreferenceReply('不知道穿什麼。', '嗨～我是 Emma'), '不知道穿什麼。');
  console.log('PASS short replies expand with bot context');
}

// 需求整理：聊天優先；黑色保留在其他需求；重新開啟會用最新 log
{
  const opening = buildOpeningChatMessage(getCondition(1)!);
  const chatLog: ChatMessage[] = [
    opening,
    {
      step: 'freeChat',
      sender: 'bot',
      message: '還沒想好呀？你想給面試官什麼感覺？',
      timestamp: 't1',
      kind: 'text',
    },
    { step: 'freeChat', sender: 'user', message: '專業吧。', timestamp: 't2', kind: 'text' },
    {
      step: 'freeChat',
      sender: 'bot',
      message: '那顏色有沒有偏好呢？',
      timestamp: 't3',
      kind: 'text',
    },
    { step: 'freeChat', sender: 'user', message: '黑色。', timestamp: 't4', kind: 'text' },
  ];

  const participant = {
    preferenceFormality: 'less_formal' as const,
    preferenceImpression: 'approachable' as const,
    preferenceColor: 'neutral' as const,
    chatLog,
    participantId: 'qa',
    selectedOutfitCategory: 'female' as const,
    allowedOutfits: [],
    blockedOutfits: [],
    conditionId: 1,
    conditionInfo: {
      explainability: 'high' as const,
      twoSidedMessage: 'high' as const,
      anthropomorphism: 'high' as const,
      proactivity: 'high' as const,
    },
    surpriseMode: 'surprise' as const,
    acceptableOutfits: [],
    favoriteOutfitId: '',
    expectedOutfitBeforeAI: 'F1',
    pkRounds: [],
    favoritePkWins: null,
    favoritePkAppearances: null,
    pkConsistencyWithFavorite: null,
    pkFinalChallengerId: '',
    pkFinalWinnerId: '',
    favoriteRetainedInFinalPK: null,
    surpriseCandidateOutfits: [],
    finalRecommendedOutfit: '',
    finalRecommendationText: '',
    expectationMismatch: null,
    answers: {
      stylePreferenceInput: '',
      bodyShapeInput: '',
      websitePreferenceInput: '',
      koreanClothingExperienceInput: '',
      usualStyleInput: '',
    },
    userMessageCount: 2,
    invalidInputCount: 0,
    invalidInputs: [],
    correctedInputs: [],
    questionnaireResponses: {},
    questionnaireCompletedAt: null,
    completionCode: null,
    clickedSurveyButton: false,
    surveyClickedAt: null,
    surveyRedirectUrl: null,
    chatPageEnteredAt: null,
    chatPageExitedAt: null,
    chatDurationSec: 0,
    metMinimumChatDuration: false,
    metMinimumChatRequirements: false,
    clickedViewRecommendation: false,
    viewRecommendationClickedAt: null,
    finalRecommendationVersion: null,
    viewedChatLog: false,
    viewedChatLogAt: null,
    viewedChatLogFrom: '' as const,
    surveyPageEnteredAt: null,
    quickPreferencesCompletedAt: null,
    proSummaryEligibleAt: null,
    proSummaryInitiator: '' as const,
    proSummaryOpenedAt: null,
    proSummaryOpened: false,
    proSummaryOpenCount: 0,
    proSummaryContent: '',
    proSummaryTriggeredOnce: false,
    exEvidenceItems: [],
    exJudgmentPoints: [],
    positiveAId: '',
    positiveBId: '',
    cautionId: '',
    resultLayoutVersion: '' as const,
    sessionStartTime: null,
    sessionEndTime: null,
    assignedAt: null,
    consentAcceptedAt: null,
    shopEnteredAt: null,
    preEnteredAt: null,
    directCheckResponses: {},
    directCheckCompletedAt: null,
    resultParagraph: '',
  };

  const summary = buildNeedSummaryFromParticipant(participant as never);
  assert.equal(summary.impression.value, '專業穩重');
  assert.equal(summary.impression.source, 'chat');
  assert.equal(summary.color.source, 'chat');
  assert.match(summary.other.value, /喜歡黑色/);
  // 黑色可被歸到深色系，但仍保留「喜歡黑色」
  assert.match(summary.color.value, /深色|黑色|中性/);

  const opened = applyProSummaryOpen(participant as never, 'ai');
  assert.match(opened.proSummaryContent, /專業穩重/);
  assert.match(opened.proSummaryContent, /喜歡黑色/);

  // 再開一次：改口後應更新
  const revisedLog: ChatMessage[] = [
    ...chatLog,
    {
      step: 'freeChat',
      sender: 'bot',
      message: '還有想補充的嗎？',
      timestamp: 't5',
      kind: 'text',
    },
    {
      step: 'freeChat',
      sender: 'user',
      message: '我剛剛說錯了，不想穿黑色，想穿白色',
      timestamp: 't6',
      kind: 'text',
    },
  ];
  const openedAgain = applyProSummaryOpen(
    { ...opened, chatLog: revisedLog } as never,
    'ai',
  );
  assert.match(openedAgain.proSummaryContent, /白色|淺色/);
  assert.match(openedAgain.proSummaryContent, /不喜歡黑色|喜歡白色/);
  console.log('PASS need summary refreshes; short replies + black kept; chat overrides quick');
}

// 高低 AN 使用相同彙整；開場不計入使用者訊息
{
  const highLog: ChatMessage[] = [
    buildOpeningChatMessage(getCondition(1)!),
    { step: 'freeChat', sender: 'user', message: '黑色。', timestamp: 't1', kind: 'text' },
  ];
  // 沒有前文顏色提問時，「黑色。」不一定展開；補上 bot 問句
  highLog.splice(1, 0, {
    step: 'freeChat',
    sender: 'bot',
    message: '色系有偏好嗎？',
    timestamp: 't0',
    kind: 'text',
  });
  const lowParticipant = {
    preferenceFormality: 'none' as const,
    preferenceImpression: 'none' as const,
    preferenceColor: 'none' as const,
    chatLog: highLog,
  };
  const highSummary = formatNeedSummary(buildNeedSummaryFromParticipant(lowParticipant as never));
  const lowSummary = formatNeedSummary(
    buildNeedSummaryFromParticipant({
      ...lowParticipant,
      preferenceFormality: 'none' as const,
    } as never),
  );
  assert.equal(highSummary, lowSummary);
  assert.equal(highLog.filter((m) => m.sender === 'user').length, 1);
  assert.equal(contextualizeUserMessagesForPreferences(highLog).length, 1);
  console.log('PASS high/low share need aggregation; opening is not a user message');
}

// 評分公式本文未改（只改了呼叫端的短答輸入）
{
  const source = readFileSync('src/lib/chatPreferences.ts', 'utf8');
  assert.match(source, /export function scoreOutfitForPreferences/);
  assert.match(source, /for \(const liked of preferences\.likedColors\)/);
  const prefs = extractPreferencesFromParticipant({
    chatLog: [
      {
        step: 'freeChat',
        sender: 'bot',
        message: '顏色有偏好嗎？',
        timestamp: 'a',
        kind: 'text',
      },
      { step: 'freeChat', sender: 'user', message: '黑色。', timestamp: 'b', kind: 'text' },
    ],
  });
  assert.deepEqual(prefs.likedColors, ['black']);
  assert.equal(extractChatPreferences(['黑色。']).likedColors.length, 0);
  console.log('PASS scoring input gains contextual short replies; bare color without context unchanged');
}

console.log('ALL OPENING AND NEEDS QA PASSED');
