/**
 * 簡短口語回答的上下文還原與需求整理 QA（不呼叫 OpenAI）。
 */
import assert from 'node:assert/strict';
import {
  contextualizeUserMessagesForPreferences,
  detectAmbiguousShortReplies,
  expandShortPreferenceReply,
  isAmbiguousPolarityQuestion,
} from '../src/lib/contextualPreferences';
import { extractChatPreferences, extractPreferencesFromParticipant } from '../src/lib/chatPreferences';
import { conditions, getCondition } from '../src/lib/conditions';
import {
  applyProSummaryOpen,
  buildNeedSummary,
  formatNeedSummary,
} from '../src/lib/needSummary';
import { buildOpeningChatMessage } from '../src/lib/openingMessage';
import { buildPreferenceStatusPromptBlock, userDeferredToAdvisor } from '../src/lib/preferenceStatus';
import { ChatMessage } from '../src/lib/dataRecorder';

const dual = '你有沒有特別喜歡的顏色或是想避開的顏色呢？';
const likeOnly = '你比較喜歡哪種顏色呢？';
const impressionQ = '這次面試想給人什麼感覺？';
const formalQ = '正式程度呢？';
const fitQ = '版型想怎麼抓？';
const bottomQ = '下裝有想法嗎？';

assert.equal(isAmbiguousPolarityQuestion(dual), true);
assert.equal(isAmbiguousPolarityQuestion(likeOnly), false);

type Case = {
  name: string;
  bot: string;
  user: string;
  expectExpand?: RegExp;
  expectLiked?: string[];
  expectDisliked?: string[];
  expectFamily?: 'dark' | 'light' | null;
  expectNoPrefs?: boolean;
  expectAmbiguous?: boolean;
};

const cases: Case[] = [
  { name: '黑色', bot: likeOnly, user: '黑色', expectExpand: /喜歡黑色/, expectLiked: ['black'] },
  { name: '黑色吧', bot: likeOnly, user: '黑色吧', expectExpand: /喜歡黑色/, expectLiked: ['black'] },
  { name: '白的', bot: likeOnly, user: '白的', expectExpand: /喜歡白色/, expectLiked: ['white'] },
  { name: '深色', bot: likeOnly, user: '深色', expectExpand: /喜歡深色/, expectFamily: 'dark' },
  { name: '專業', bot: impressionQ, user: '專業', expectExpand: /感覺偏專業穩重/ },
  { name: '專業吧', bot: impressionQ, user: '專業吧', expectExpand: /感覺偏專業穩重/ },
  { name: '正式點', bot: formalQ, user: '正式點', expectExpand: /希望正式一點/ },
  { name: '不要太正式', bot: formalQ, user: '不要太正式', expectExpand: /不要太正式/ },
  { name: '寬鬆一點', bot: fitQ, user: '寬鬆一點', expectExpand: /寬鬆一點的版型/ },
  { name: '褲子', bot: bottomQ, user: '褲子', expectExpand: /喜歡褲裝/ },
  { name: '不要裙子', bot: bottomQ, user: '不要裙子', expectExpand: /不要裙子/ },
  { name: '隨便', bot: likeOnly, user: '隨便', expectNoPrefs: true },
  { name: '都可以', bot: likeOnly, user: '都可以', expectNoPrefs: true },
  { name: '沒差', bot: likeOnly, user: '沒差', expectNoPrefs: true },
  { name: '不知道', bot: likeOnly, user: '不知道', expectNoPrefs: true },
  { name: '你決定', bot: likeOnly, user: '你決定', expectNoPrefs: true },
  { name: '我剛說錯了', bot: likeOnly, user: '我剛說錯了', expectNoPrefs: true },
  { name: '不要黑色了', bot: likeOnly, user: '不要黑色了', expectDisliked: ['black'] },
  { name: '還是白色好了', bot: likeOnly, user: '還是白色好了', expectExpand: /喜歡白色/, expectLiked: ['white'] },
  { name: '灰色好了', bot: likeOnly, user: '灰色好了', expectExpand: /喜歡灰色/, expectLiked: ['gray'] },
  { name: '帥一點吧', bot: impressionQ, user: '帥一點吧', expectExpand: /感覺偏簡約俐落/ },
  { name: '輕鬆', bot: formalQ, user: '輕鬆', expectExpand: /不要太正式/ },
  {
    name: 'dual-黑色吧-ambiguous',
    bot: dual,
    user: '黑色吧',
    expectNoPrefs: true,
    expectAmbiguous: true,
  },
];

for (const item of cases) {
  const expanded = expandShortPreferenceReply(item.user, item.bot);
  if (item.expectExpand) assert.match(expanded, item.expectExpand, item.name);
  const prefs = extractChatPreferences([expanded]);
  if (item.expectLiked) assert.deepEqual(prefs.likedColors, item.expectLiked, item.name);
  if (item.expectDisliked) {
    assert.ok(
      item.expectDisliked.every((color) => prefs.dislikedColors.includes(color as never)),
      item.name,
    );
  }
  if (item.expectFamily !== undefined) {
    assert.equal(prefs.likedColorFamily, item.expectFamily, item.name);
  }
  if (item.expectNoPrefs) {
    assert.equal(prefs.likedColors.length, 0, item.name);
    assert.equal(prefs.dislikedColors.length, 0, item.name);
  }
  if (item.expectAmbiguous) {
    const log = [
      { sender: 'bot' as const, message: item.bot, kind: 'text' as const },
      { sender: 'user' as const, message: item.user, kind: 'text' as const },
    ];
    assert.ok(detectAmbiguousShortReplies(log).length > 0, item.name);
  }
  // 專業短答不可誤寫正式度
  if (item.name.startsWith('專業')) {
    assert.equal(prefs.wantsFormal, false, `${item.name} must not set wantsFormal`);
  }
}
console.log(`PASS ${cases.length} short-reply cases`);

assert.equal(userDeferredToAdvisor(['你決定']), true);
assert.equal(userDeferredToAdvisor(['黑色吧']), false);

// 修改偏好：舊黑移除、新白生效
{
  const log: ChatMessage[] = [
    buildOpeningChatMessage(getCondition(1)!),
    { step: 'freeChat', sender: 'bot', message: likeOnly, timestamp: '1', kind: 'text' },
    { step: 'freeChat', sender: 'user', message: '黑色吧', timestamp: '2', kind: 'text' },
    { step: 'freeChat', sender: 'bot', message: '还有别的吗？', timestamp: '3', kind: 'text' },
    { step: 'freeChat', sender: 'user', message: '不要黑色了', timestamp: '4', kind: 'text' },
    { step: 'freeChat', sender: 'bot', message: likeOnly, timestamp: '5', kind: 'text' },
    { step: 'freeChat', sender: 'user', message: '還是白色好了', timestamp: '6', kind: 'text' },
  ];
  const prefs = extractPreferencesFromParticipant({ chatLog: log });
  assert.ok(prefs.dislikedColors.includes('black'));
  assert.ok(prefs.likedColors.includes('white'));
  assert.ok(!prefs.likedColors.includes('black'));
  console.log('PASS preference revision removes old like and keeps white');
}

// 需求整理即時更新 + 聊天覆蓋快速設定；黑色保留在其他需求
{
  const log: ChatMessage[] = [
    buildOpeningChatMessage(getCondition(1)!),
    { step: 'freeChat', sender: 'bot', message: impressionQ, timestamp: '1', kind: 'text' },
    { step: 'freeChat', sender: 'user', message: '專業吧', timestamp: '2', kind: 'text' },
    { step: 'freeChat', sender: 'bot', message: likeOnly, timestamp: '3', kind: 'text' },
    { step: 'freeChat', sender: 'user', message: '黑色吧', timestamp: '4', kind: 'text' },
  ];
  const participantBase = {
    preferenceFormality: 'less_formal' as const,
    preferenceImpression: 'approachable' as const,
    preferenceColor: 'neutral' as const,
    chatLog: log,
  };
  const summary = buildNeedSummary({
    ...participantBase,
    userMessages: contextualizeUserMessagesForPreferences(log),
    preferences: extractPreferencesFromParticipant(participantBase),
  });
  assert.equal(summary.impression.source, 'chat');
  assert.equal(summary.impression.value, '專業穩重');
  assert.equal(summary.color.source, 'chat');
  assert.match(summary.other.value, /喜歡黑色/);

  const opened = applyProSummaryOpen(
    {
      ...participantBase,
      participantId: 'qa',
      selectedOutfitCategory: 'female',
      allowedOutfits: [],
      blockedOutfits: [],
      conditionId: 1,
      conditionInfo: {
        explainability: 'high',
        twoSidedMessage: 'high',
        anthropomorphism: 'high',
        proactivity: 'high',
      },
      surpriseMode: 'surprise',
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
      viewedChatLogFrom: '',
      surveyPageEnteredAt: null,
      quickPreferencesCompletedAt: null,
      proSummaryEligibleAt: null,
      proSummaryInitiator: '',
      proSummaryOpenedAt: null,
      proSummaryOpened: false,
      proSummaryOpenCount: 0,
      proSummaryContent: '正式程度：不要太正式\n希望呈現的感覺：親和自然\n色系偏好：中性色\n其他已提及需求：尚未提供',
      proSummaryTriggeredOnce: false,
      exEvidenceItems: [],
      exJudgmentPoints: [],
      positiveAId: '',
      positiveBId: '',
      cautionId: '',
      resultLayoutVersion: '',
      sessionStartTime: null,
      sessionEndTime: null,
      assignedAt: null,
      consentAcceptedAt: null,
      shopEnteredAt: null,
      preEnteredAt: null,
      directCheckResponses: {},
      directCheckCompletedAt: null,
      resultParagraph: '',
    } as never,
    'ai',
  );
  assert.match(opened.proSummaryContent, /專業穩重/);
  assert.match(opened.proSummaryContent, /喜歡黑色/);
  assert.doesNotMatch(opened.proSummaryContent, /親和自然/);
  console.log('PASS need summary refresh overrides stale quick snapshot text');
}

// 高低 AN 相同短答邏輯；歧義狀態進入 Prompt
{
  const log = [
    buildOpeningChatMessage(getCondition(1)!),
    { sender: 'bot' as const, message: dual, kind: 'text' as const, step: 'freeChat', timestamp: '1' },
    { sender: 'user' as const, message: '黑色吧', kind: 'text' as const, step: 'freeChat', timestamp: '2' },
  ];
  const block = buildPreferenceStatusPromptBlock({
    quick: {
      preferenceFormality: 'none',
      preferenceImpression: 'none',
      preferenceColor: 'none',
    },
    chatPreferences: extractChatPreferences(contextualizeUserMessagesForPreferences(log)),
    userMessages: contextualizeUserMessagesForPreferences(log),
    chatLog: log,
  });
  assert.match(block, /待確認的歧義短答/);
  assert.match(block, /同一則同時問/);
  const highGreeting = new Set(
    conditions.filter((c) => c.anthropomorphism === 'high').map((c) => c.greetingText),
  );
  assert.equal(highGreeting.size, 1);
  console.log('PASS ambiguous status injected; high/low share recognition helpers');
}

console.log('ALL SHORT REPLY QA PASSED');
