/**
 * 16 條件結構煙霧測試：開場、需求整理、評分入口、門檻常數（不呼叫 OpenAI）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { conditions, getCondition } from '../src/lib/conditions';
import { extractPreferencesFromParticipant } from '../src/lib/chatPreferences';
import { buildNeedSummaryFromParticipant, formatNeedSummary } from '../src/lib/needSummary';
import { buildOpeningChatMessage } from '../src/lib/openingMessage';
import { buildFreeChatSystemPrompt } from '../src/lib/botPrompts';
import { buildExperimentKnowledgeBlock } from '../src/lib/experimentKnowledge';
import { contextualizeUserMessagesForPreferences } from '../src/lib/contextualPreferences';
import { extractChatPreferences } from '../src/lib/chatPreferences';

assert.equal(conditions.length, 16);
const combos = new Set(
  conditions.map(
    (c) =>
      `${c.explainability}-${c.twoSidedMessage}-${c.anthropomorphism}-${c.proactivity}`,
  ),
);
assert.equal(combos.size, 16, 'all EX×TS×AN×PRO combinations present');

for (const condition of conditions) {
  const opening = buildOpeningChatMessage(condition);
  assert.equal(opening.kind, 'opening');
  assert.equal(opening.sender, 'bot');
  assert.ok(opening.message.length > 0);
  if (condition.anthropomorphism === 'high') {
    assert.match(opening.message, /Emma/);
    assert.doesNotMatch(opening.message, /我很期待與你合作/);
  } else {
    assert.match(opening.message, /A\.STUDIO AI/);
  }

  const log = [
    opening,
    {
      step: 'freeChat',
      sender: 'bot' as const,
      message: '你比較喜歡哪種顏色呢？',
      timestamp: '1',
      kind: 'text' as const,
    },
    {
      step: 'freeChat',
      sender: 'user' as const,
      message: '黑色吧',
      timestamp: '2',
      kind: 'text' as const,
    },
  ];
  const prefs = extractPreferencesFromParticipant({ chatLog: log });
  assert.deepEqual(prefs.likedColors, ['black']);
  const summary = formatNeedSummary(
    buildNeedSummaryFromParticipant({
      preferenceFormality: 'less_formal',
      preferenceImpression: 'approachable',
      preferenceColor: 'neutral',
      chatLog: log,
    }),
  );
  assert.match(summary, /喜歡黑色/);

  const knowledge = buildExperimentKnowledgeBlock(
    {
      selectedOutfitCategory: 'female',
      allowedOutfits: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'],
      expectedOutfitBeforeAI: 'F1',
      finalRecommendedOutfit: condition.conditionId % 2 === 0 ? 'F1' : 'F3',
      surpriseMode: condition.conditionId % 2 === 0 ? 'no_surprise' : 'surprise',
      chatPreferences: prefs,
      quickPreferences: {
        preferenceFormality: 'less_formal',
        preferenceImpression: 'approachable',
        preferenceColor: 'neutral',
      },
      userMessages: contextualizeUserMessagesForPreferences(log),
      recentChatLog: log,
    },
    condition,
  );
  const prompt = buildFreeChatSystemPrompt({ condition, experimentKnowledge: knowledge });
  assert.match(prompt, /背景需求狀態/);
  if (condition.anthropomorphism === 'high') {
    assert.match(prompt, /風格示範|示範 A/);
    assert.doesNotMatch(prompt, /請選擇希望呈現的面試形象：專業穩重、親和自然或俐落自信/);
  } else {
    assert.match(prompt, /不要使用第一人稱/);
  }
}
console.log('PASS 16 conditions: opening, short-reply needs, prompt status');

const chatPage = readFileSync('src/app/chat/ChatPageContent.tsx', 'utf8');
assert.match(chatPage, /MIN_CHAT_MS = 3 \* 60 \* 1000/);
assert.match(chatPage, /MAX_CHAT_MS = 5 \* 60 \* 1000/);
assert.match(chatPage, /MIN_USER_MESSAGES = 3/);
assert.match(chatPage, /buildOpeningChatMessage/);
console.log('PASS chat time gates and opening seed still present');
console.log('ALL CONDITIONS SMOKE PASSED');
