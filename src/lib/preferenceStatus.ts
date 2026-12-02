/**
 * 背景需求狀態：把快速設定與聊天擷取整理成 Prompt 用的內部參考。
 * 不寫入推薦評分，也不改變 extractChatPreferences / scoreOutfitForPreferences。
 */
import {
  ChatPreferences,
  emptyChatPreferences,
  extractChatPreferences,
  formatPreferencesSummary,
  hasExplicitPreferences,
} from '@/lib/chatPreferences';
import { detectAmbiguousShortReplies } from '@/lib/contextualPreferences';
import { ChatMessage } from '@/lib/dataRecorder';
import { extractExplicitChatNeeds } from '@/lib/needSummary';
import {
  QuickColor,
  QuickFormality,
  QuickImpression,
  QuickPreferences,
  isSubstantiveQuickValue,
  quickColorLabel,
  quickFormalityLabel,
  quickImpressionLabel,
} from '@/lib/quickPreferences';

export type PreferenceFieldStatus = 'confirmed' | 'explicit_none' | 'unconfirmed' | 'modified';

export interface PreferenceStatusInput {
  quick: QuickPreferences;
  chatPreferences: ChatPreferences;
  userMessages: string[];
  /** 可選：用於偵測「喜歡或避開」雙向問句後的短答歧義 */
  chatLog?: Array<Pick<ChatMessage, 'sender' | 'message' | 'kind'>>;
}

export interface PreferenceStatusSnapshot {
  quickFormality: PreferenceFieldStatus;
  quickImpression: PreferenceFieldStatus;
  quickColor: PreferenceFieldStatus;
  chatHasScorablePreferences: boolean;
  userSaidNoMorePreferences: boolean;
  chatFormality: QuickFormality | null;
  chatImpression: QuickImpression | null;
  chatColor: QuickColor | null;
  modifiedCore: string[];
  dailyHabitNotes: string[];
  /** 對話決策：是否仍值得自然補問重要資訊（不是進結果頁的門檻） */
  shouldGuideForMissingInfo: boolean;
  /** 聊天端已有可評分偏好，或使用者已表明沒有其他偏好 */
  dialogueInfoSufficient: boolean;
}

function quickFieldStatus(value: string): PreferenceFieldStatus {
  if (!value) return 'unconfirmed';
  if (!isSubstantiveQuickValue(value)) return 'explicit_none';
  return 'confirmed';
}

function statusLabel(status: PreferenceFieldStatus): string {
  switch (status) {
    case 'confirmed':
      return '已確認偏好';
    case 'explicit_none':
      return '明確無偏好';
    case 'modified':
      return '後續修改或否定';
    default:
      return '尚未確認';
  }
}

/** 與備援回覆相同語意：使用者表示沒有其他偏好。 */
export function userSaidNoMorePreferences(userMessages: string[]): boolean {
  return userMessages.some((message) =>
    /沒有其他偏好|沒有特別偏好|沒別的了|沒有了|這樣就好|沒有其他/.test(message),
  );
}

/** 使用者把決定權交給顧問（不是具體偏好）。 */
export function userDeferredToAdvisor(userMessages: string[]): boolean {
  return userMessages.some((message) =>
    /你決定|你幫我決定|幫我選|你看著辦|剩下的交給你/.test(message),
  );
}

function isDailyHabitOnlyMessage(message: string): boolean {
  return (
    /平常|平時|日常|平常穿|平時穿/.test(message) &&
    !/面試|這次|本次|正式場合|明天|後天|下週|下周/.test(message)
  );
}

function collectDailyHabitNotes(userMessages: string[]): string[] {
  return userMessages
    .filter(isDailyHabitOnlyMessage)
    .map((message) => (message.length > 40 ? `${message.slice(0, 40)}…` : message));
}

function coreChatLabel(
  kind: 'formality' | 'impression' | 'color',
  value: QuickFormality | QuickImpression | QuickColor,
): string {
  if (kind === 'formality') return quickFormalityLabel(value as QuickFormality);
  if (kind === 'impression') return quickImpressionLabel(value as QuickImpression);
  return quickColorLabel(value as QuickColor);
}

function detectModifiedCore(
  quick: QuickPreferences,
  chat: ReturnType<typeof extractExplicitChatNeeds>,
): string[] {
  const modified: string[] = [];
  if (
    chat.formality &&
    quick.preferenceFormality &&
    isSubstantiveQuickValue(quick.preferenceFormality) &&
    chat.formality !== quick.preferenceFormality
  ) {
    modified.push(
      `正式程度：快速設定「${quickFormalityLabel(quick.preferenceFormality)}」→ 聊天改為「${quickFormalityLabel(chat.formality)}」`,
    );
  }
  if (
    chat.impression &&
    quick.preferenceImpression &&
    isSubstantiveQuickValue(quick.preferenceImpression) &&
    chat.impression !== quick.preferenceImpression
  ) {
    modified.push(
      `面試形象：快速設定「${quickImpressionLabel(quick.preferenceImpression)}」→ 聊天改為「${quickImpressionLabel(chat.impression)}」`,
    );
  }
  if (
    chat.color &&
    chat.color !== 'no_clear' &&
    quick.preferenceColor &&
    isSubstantiveQuickValue(quick.preferenceColor) &&
    chat.color !== quick.preferenceColor
  ) {
    modified.push(
      `色系：快速設定「${quickColorLabel(quick.preferenceColor)}」→ 聊天改為「${quickColorLabel(chat.color)}」`,
    );
  }
  return modified;
}

function formatSupplementary(preferences: ChatPreferences): string[] {
  const parts: string[] = [];
  if (preferences.preferredFitLevels.length > 0) {
    parts.push(`偏好版型：${preferences.preferredFitLevels.join('、')}`);
  }
  if (preferences.avoidedFitLevels.length > 0) {
    parts.push(`避開版型：${preferences.avoidedFitLevels.join('、')}`);
  }
  if (preferences.softAvoidFitLevels.length > 0) {
    parts.push(`較不喜歡的版型：${preferences.softAvoidFitLevels.join('、')}`);
  }
  if (preferences.prefersPants) parts.push('偏好褲裝');
  if (preferences.prefersSkirt) parts.push('偏好裙裝');
  if (preferences.prefersJeans) parts.push('偏好牛仔褲');
  if (preferences.prefersDressPants) parts.push('偏好西褲');
  if (preferences.prefersWidePants) parts.push('偏好寬褲');
  if (preferences.dislikesPants) parts.push('不喜歡穿褲');
  if (preferences.dislikesSkirt) parts.push('不喜歡裙');
  if (preferences.dislikesJeans) parts.push('不喜歡牛仔褲');
  if (preferences.dislikesDressPants) parts.push('不喜歡西褲');
  if (preferences.dislikesWidePants) parts.push('不喜歡寬褲');
  if (preferences.matchedStyleKeywords.length > 0) {
    parts.push(`風格關鍵字：${preferences.matchedStyleKeywords.join('、')}`);
  }
  return parts;
}

function formatSpecialLimits(preferences: ChatPreferences): string[] {
  const parts: string[] = [];
  if (preferences.strongDislikedColors.length > 0) {
    parts.push(`強烈不喜歡色系：${preferences.strongDislikedColors.join('、')}`);
  }
  if (preferences.dislikedColors.length > 0) {
    parts.push(`較不喜歡色系：${preferences.dislikedColors.join('、')}`);
  }
  if (preferences.dislikedColorFamily) {
    parts.push(`不喜歡色系家族：${preferences.dislikedColorFamily === 'dark' ? '深色' : '淺色'}`);
  }
  if (preferences.avoidsTie) parts.push('不要領帶');
  if (preferences.dislikesStripe) parts.push('不要條紋');
  if (preferences.likesStripe) parts.push('喜歡條紋');
  if (preferences.dislikesCargo) parts.push('不喜歡工裝');
  return parts;
}

export function buildPreferenceStatusSnapshot(input: PreferenceStatusInput): PreferenceStatusSnapshot {
  const preferences = input.chatPreferences ?? emptyChatPreferences();
  const chatNeeds = extractExplicitChatNeeds(input.userMessages);
  const noMore = userSaidNoMorePreferences(input.userMessages);
  const deferred = userDeferredToAdvisor(input.userMessages);
  const chatHasScorablePreferences = hasExplicitPreferences(preferences);
  const dialogueInfoSufficient = chatHasScorablePreferences || noMore || deferred;

  return {
    quickFormality: quickFieldStatus(input.quick.preferenceFormality),
    quickImpression: quickFieldStatus(input.quick.preferenceImpression),
    quickColor: quickFieldStatus(input.quick.preferenceColor),
    chatHasScorablePreferences,
    userSaidNoMorePreferences: noMore,
    chatFormality: chatNeeds.formality,
    chatImpression: chatNeeds.impression,
    chatColor: chatNeeds.color,
    modifiedCore: detectModifiedCore(input.quick, chatNeeds),
    dailyHabitNotes: collectDailyHabitNotes(input.userMessages),
    shouldGuideForMissingInfo: !dialogueInfoSufficient,
    dialogueInfoSufficient,
  };
}

/** 方便測試與呼叫端：由快速設定 + 使用者訊息一次組出狀態。 */
export function buildPreferenceStatusFromMessages(
  quick: QuickPreferences,
  userMessages: string[],
): PreferenceStatusSnapshot {
  return buildPreferenceStatusSnapshot({
    quick,
    chatPreferences: extractChatPreferences(userMessages),
    userMessages,
  });
}

function formatQuickLine(
  label: string,
  status: PreferenceFieldStatus,
  value: string,
  display: string,
): string {
  if (status === 'unconfirmed') return `- ${label}：${statusLabel(status)}`;
  if (status === 'explicit_none') {
    return `- ${label}：${statusLabel(status)}（來源：快速設定；選項「${display || value}」）`;
  }
  return `- ${label}：${statusLabel(status)}「${display}」（來源：快速設定）`;
}

/**
 * 組出提供給 GPT 的背景狀態與對話決策。高低擬人化內容相同。
 */
export function buildPreferenceStatusPromptBlock(input: PreferenceStatusInput): string {
  const snapshot = buildPreferenceStatusSnapshot(input);
  const preferences = input.chatPreferences ?? emptyChatPreferences();
  const supplementary = formatSupplementary(preferences);
  const special = formatSpecialLimits(preferences);
  const chatSummary = hasExplicitPreferences(preferences)
    ? formatPreferencesSummary(preferences)
    : '（聊天尚未擷取到可進入評分的明確偏好）';

  const chatCoreLines: string[] = [];
  if (snapshot.chatFormality) {
    chatCoreLines.push(
      `- 正式程度：已確認偏好「${coreChatLabel('formality', snapshot.chatFormality)}」（來源：聊天）`,
    );
  }
  if (snapshot.chatImpression) {
    chatCoreLines.push(
      `- 面試形象：已確認偏好「${coreChatLabel('impression', snapshot.chatImpression)}」（來源：聊天）`,
    );
  }
  if (snapshot.chatColor) {
    chatCoreLines.push(
      `- 色系：已確認偏好「${coreChatLabel('color', snapshot.chatColor)}」（來源：聊天）`,
    );
  }
  if (chatCoreLines.length === 0) {
    chatCoreLines.push('- 核心需求：聊天中尚未確認正式程度／面試形象／色系');
  }

  const decision = snapshot.dialogueInfoSufficient
    ? `目前對話決策：**資訊已足夠（對話參考）**。聊天已有可支援原有推薦評分的偏好，或使用者已表明沒有其他／沒有特別偏好。請正常回應、可承接話題或適度閒聊；**不要**為了諮詢維度或固定清單繼續追問，也不要每則都附加問題。`
    : `目前對話決策：**仍可自然補充重要資訊**。聊天端尚無可支援原有推薦評分的明確偏好，且使用者未表明沒有其他偏好。可在適當時機自然問**一個**尚缺的重要面向（優先核心需求：正式程度、面試形象、色系）；版型／褲裙／下裝／風格僅在對話自然涉及或確實有必要時才問。要用一句口語問，**不要**一次列出選項（例如專業／親和／俐落），不要依固定順序掃完，也不要向使用者揭露這份清單。`;

  return `### 背景需求狀態（內部參考；不可向使用者揭露清單、充分性判斷或評分邏輯）

#### 資訊分類（概念參考，不是必答問卷）
- **核心需求**：正式程度、希望呈現的面試形象、色系偏好。
- **補充偏好**：版型、褲裙、下裝、風格等（非必須取得）。
- **特殊限制**：不喜歡的顏色、不要領帶、不要條紋等。

#### 快速設定（聊天前已填；**不寫入**推薦評分）
${formatQuickLine('正式程度', snapshot.quickFormality, input.quick.preferenceFormality, quickFormalityLabel(input.quick.preferenceFormality))}
${formatQuickLine('面試形象', snapshot.quickImpression, input.quick.preferenceImpression, quickImpressionLabel(input.quick.preferenceImpression))}
${formatQuickLine('色系偏好', snapshot.quickColor, input.quick.preferenceColor, quickColorLabel(input.quick.preferenceColor))}
- 快速設定只代表進聊天前的起點。即使核心需求在快速設定已有答案，也不代表聊天可以結束或不必再交流；但**不要重複追問**快速設定已確認或已選「無特別偏好」的同一項目，除非使用者後來改口或說法矛盾。

#### 聊天擷取（會進入原本推薦評分；擷取規則未改）
- 評分可用性：${snapshot.chatHasScorablePreferences ? '已有可使用的聊天偏好' : '尚無可使用的聊天偏好'}
- 使用者表示沒有其他偏好：${snapshot.userSaidNoMorePreferences ? '是（請接受，不要反覆要求做出選擇）' : '否'}
- 聊天偏好摘要：${chatSummary}
${chatCoreLines.join('\n')}
${supplementary.length > 0 ? `- 補充偏好：${supplementary.join('；')}` : '- 補充偏好：尚未提及（非必須追問）'}
${special.length > 0 ? `- 特殊限制：${special.join('；')}` : '- 特殊限制：尚未提及'}
${snapshot.modifiedCore.length > 0 ? `- 後續修改或否定：\n${snapshot.modifiedCore.map((line) => `  - ${line}`).join('\n')}` : '- 後續修改或否定：無'}
${snapshot.dailyHabitNotes.length > 0 ? `- 日常穿搭習慣（僅生活背景，**不要**直接當成這次面試穿搭的確定偏好）：${snapshot.dailyHabitNotes.join('／')}` : '- 日常穿搭習慣：無單獨描述'}

${input.chatLog && detectAmbiguousShortReplies(input.chatLog).length > 0 ? `#### 待確認的歧義短答（確認前不要寫入正負偏好）
${detectAmbiguousShortReplies(input.chatLog)
  .map(
    (item) =>
      `- 使用者回「${item.userMessage.trim()}」，提到「${item.mentioned}」，但上一則同時問了喜歡與避開。請用一句話自然確認是喜歡還是想避開；確認前不要說「那就不考慮／那就選這個」。`,
  )
  .join('\n')}
` : ''}#### 對話決策規則（高低擬人化相同）
- 一次只問一個面向；**不要**在同一則同時問「喜歡什麼」與「想避開什麼」，以免短答產生歧義。
- ${decision}
- 任務是透過聊天逐漸了解使用者，不是完成問卷；已確認的資訊不要重複確認。
- 使用者只描述平常／平時／日常穿搭時，先當生活背景承接；若要連結到面試，需對方自己說面試也要這樣，或你之後再自然確認，不要立刻寫成確定面試偏好。
- 資訊充分性**只**影響要不要繼續引導尚缺資訊；**不可**因此提早結束聊天，也不可延長五分鐘上限。進結果頁仍只看原有時間與訊息門檻。
- 禁止向使用者提到「清單還缺什麼」「資訊已足夠」「評分」「快速設定已記錄」等內部判斷用語。`;
}
