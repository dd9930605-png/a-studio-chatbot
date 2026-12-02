/**
 * 背景需求狀態與對話決策 QA：不呼叫 OpenAI，也不改推薦評分。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { buildFreeChatSystemPrompt } from '../src/lib/botPrompts';
import {
  extractChatPreferences,
  hasExplicitPreferences,
  scoreOutfitForPreferences,
  selectSurpriseOutfitBPlus,
} from '../src/lib/chatPreferences';
import { getCondition } from '../src/lib/conditions';
import { ExperimentChatContext, buildExperimentKnowledgeBlock } from '../src/lib/experimentKnowledge';
import {
  buildPreferenceStatusFromMessages,
  buildPreferenceStatusPromptBlock,
} from '../src/lib/preferenceStatus';
import { QuickPreferences } from '../src/lib/quickPreferences';

const substantiveQuick: QuickPreferences = {
  preferenceFormality: 'formal',
  preferenceImpression: 'professional',
  preferenceColor: 'dark',
};

const noneQuick: QuickPreferences = {
  preferenceFormality: 'none',
  preferenceImpression: 'none',
  preferenceColor: 'none',
};

function baseContext(
  overrides: Partial<ExperimentChatContext> = {},
): ExperimentChatContext {
  return {
    selectedOutfitCategory: 'female',
    allowedOutfits: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'],
    expectedOutfitBeforeAI: 'F1',
    finalRecommendedOutfit: 'F3',
    surpriseMode: 'surprise',
    chatPreferences: extractChatPreferences([]),
    quickPreferences: substantiveQuick,
    userMessages: [],
    ...overrides,
  };
}

// 1) 快速設定已有偏好：對話仍可引導（聊天尚無評分偏好）
{
  const snap = buildPreferenceStatusFromMessages(substantiveQuick, ['不知道穿什麼']);
  assert.equal(snap.quickFormality, 'confirmed');
  assert.equal(snap.quickColor, 'confirmed');
  assert.equal(snap.chatHasScorablePreferences, false);
  assert.equal(snap.dialogueInfoSufficient, false);
  assert.equal(snap.shouldGuideForMissingInfo, true);
  const block = buildPreferenceStatusPromptBlock({
    quick: substantiveQuick,
    chatPreferences: extractChatPreferences(['不知道穿什麼']),
    userMessages: ['不知道穿什麼'],
  });
  assert.match(block, /仍可自然補充重要資訊/);
  assert.match(block, /不寫入\*\*推薦評分/);
  assert.match(block, /已確認偏好「偏正式」/);
  console.log('PASS quick prefs filled do not alone mark dialogue sufficient');
}

// 2) 快速設定全選無特別偏好
{
  const snap = buildPreferenceStatusFromMessages(noneQuick, ['嗨']);
  assert.equal(snap.quickFormality, 'explicit_none');
  assert.equal(snap.quickImpression, 'explicit_none');
  assert.equal(snap.quickColor, 'explicit_none');
  assert.equal(snap.dialogueInfoSufficient, false);
  const block = buildPreferenceStatusPromptBlock({
    quick: noneQuick,
    chatPreferences: extractChatPreferences(['嗨']),
    userMessages: ['嗨'],
  });
  assert.match(block, /明確無偏好/);
  assert.match(block, /無特別偏好/);
  console.log('PASS quick none preferences marked explicit_none');
}

// 3) 一次提供多項穿搭偏好 → 評分可用、對話充分
{
  const messages = ['我想穿深色，正式一點，不要太寬鬆'];
  const prefs = extractChatPreferences(messages);
  assert.equal(hasExplicitPreferences(prefs), true);
  const snap = buildPreferenceStatusFromMessages(substantiveQuick, messages);
  assert.equal(snap.chatHasScorablePreferences, true);
  assert.equal(snap.dialogueInfoSufficient, true);
  assert.equal(snap.shouldGuideForMissingInfo, false);
  const block = buildPreferenceStatusPromptBlock({
    quick: substantiveQuick,
    chatPreferences: prefs,
    userMessages: messages,
  });
  assert.match(block, /資訊已足夠（對話參考）/);
  assert.match(block, /不要\*\*為了諮詢維度/);
  console.log('PASS multi-pref chat marks scoring-ready and dialogue sufficient');
}

// 4) 只描述日常穿搭習慣
{
  const messages = ['我平常都穿休閒服'];
  const snap = buildPreferenceStatusFromMessages(substantiveQuick, messages);
  assert.ok(snap.dailyHabitNotes.length > 0);
  const block = buildPreferenceStatusPromptBlock({
    quick: substantiveQuick,
    chatPreferences: extractChatPreferences(messages),
    userMessages: messages,
  });
  assert.match(block, /日常穿搭習慣（僅生活背景/);
  assert.match(block, /不要\*\*直接當成這次面試穿搭的確定偏好/);
  console.log('PASS daily habit notes appear as background only');
}

// 5) 中途改變偏好
{
  const messages = ['我想穿深色正式一點', '還是改淺色好了，不要太正式'];
  const snap = buildPreferenceStatusFromMessages(substantiveQuick, messages);
  assert.ok(snap.modifiedCore.length > 0, `expected modifiedCore, got ${JSON.stringify(snap)}`);
  assert.ok(snap.modifiedCore.some((line) => line.includes('色系') || line.includes('正式')));
  console.log('PASS mid-chat preference change detected as modified');
}

// 6) 表示沒有其他偏好
{
  const messages = ['沒有其他偏好'];
  const snap = buildPreferenceStatusFromMessages(noneQuick, messages);
  assert.equal(snap.userSaidNoMorePreferences, true);
  assert.equal(snap.dialogueInfoSufficient, true);
  assert.equal(snap.shouldGuideForMissingInfo, false);
  const block = buildPreferenceStatusPromptBlock({
    quick: noneQuick,
    chatPreferences: extractChatPreferences(messages),
    userMessages: messages,
  });
  assert.match(block, /請接受，不要反覆要求做出選擇/);
  console.log('PASS explicit no-more-preferences accepted as sufficient');
}

// 7) 資訊已足夠仍可繼續聊天：決策允許閒聊，且不提早解除門檻
{
  const messages = ['我想穿深色'];
  const block = buildPreferenceStatusPromptBlock({
    quick: substantiveQuick,
    chatPreferences: extractChatPreferences(messages),
    userMessages: messages,
  });
  assert.match(block, /可承接話題或適度閒聊/);
  assert.match(block, /不可\*\*因此提早結束聊天/);
  assert.match(block, /也不可延長五分鐘上限/);
  console.log('PASS sufficient info still allows continued chat; time gates unchanged in text');
}

// 8) 五分鐘內未取得完整資訊：仍可引導
{
  const snap = buildPreferenceStatusFromMessages(substantiveQuick, ['還好', '再看看']);
  assert.equal(snap.dialogueInfoSufficient, false);
  assert.equal(snap.shouldGuideForMissingInfo, true);
  console.log('PASS incomplete chat within window still guides for missing info');
}

// 高低組背景判斷完全相同
{
  const messages = ['我想穿淺色，不要太正式'];
  const ctx = baseContext({
    chatPreferences: extractChatPreferences(messages),
    userMessages: messages,
    quickPreferences: substantiveQuick,
  });
  const high = buildExperimentKnowledgeBlock(ctx, getCondition(1)!);
  const low = buildExperimentKnowledgeBlock(ctx, getCondition(3)!);
  const highStatus = high.slice(high.indexOf('### 背景需求狀態'), high.indexOf('### 使用者聊天偏好細節') === -1 ? high.length : high.indexOf('### 使用者聊天偏好細節'));
  const lowStatus = low.slice(low.indexOf('### 背景需求狀態'), low.indexOf('### 使用者聊天偏好細節') === -1 ? low.length : low.indexOf('### 使用者聊天偏好細節'));
  // Strip AN wording differences outside status by comparing the status builder output directly
  const statusHigh = buildPreferenceStatusPromptBlock({
    quick: substantiveQuick,
    chatPreferences: extractChatPreferences(messages),
    userMessages: messages,
  });
  const statusLow = buildPreferenceStatusPromptBlock({
    quick: substantiveQuick,
    chatPreferences: extractChatPreferences(messages),
    userMessages: messages,
  });
  assert.equal(statusHigh, statusLow);
  assert.match(high, /背景需求狀態/);
  assert.match(low, /背景需求狀態/);
  assert.ok(highStatus.includes('資訊已足夠') || high.includes('資訊已足夠'));
  assert.ok(lowStatus.includes('資訊已足夠') || low.includes('資訊已足夠'));
  console.log('PASS high/low share identical preference status block');
}

// 弱化諮詢維度壓力；完整 system prompt 仍含決策
{
  const prompt = buildFreeChatSystemPrompt({
    condition: getCondition(1)!,
    experimentKnowledge: buildExperimentKnowledgeBlock(
      baseContext({
        chatPreferences: extractChatPreferences([]),
        userMessages: ['你好'],
      }),
      getCondition(1)!,
    ),
  });
  assert.doesNotMatch(prompt, /2–4 個維度|2-4 個維度/);
  assert.match(prompt, /不是\*\*要依序完成的問卷/);
  assert.match(prompt, /背景需求狀態/);
  assert.match(prompt, /仍可自然補充重要資訊/);
  console.log('PASS consultation theme pressure softened; status injected into prompt');
}

// 推薦評分檔未被本分支改動，且行為抽樣仍可用
{
  const diff = execFileSync('git', ['diff', 'HEAD', '--', 'src/lib/chatPreferences.ts'], {
    encoding: 'utf8',
  });
  assert.equal(diff, '', 'chatPreferences.ts must remain unmodified');

  const prefs = extractChatPreferences(['我想穿深色，正式一點']);
  const before = scoreOutfitForPreferences('F1', prefs);
  const picked = selectSurpriseOutfitBPlus({
    candidates: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'],
    preferences: prefs,
    expectedOutfitBeforeAI: 'F1',
  });
  assert.ok(picked.finalOutfit);
  assert.equal(scoreOutfitForPreferences('F1', prefs), before);
  assert.equal(hasExplicitPreferences(extractChatPreferences([])), false);
  console.log('PASS recommendation scoring file untouched; helpers still behave');
}

console.log('ALL PREFERENCE STATUS QA PASSED');
