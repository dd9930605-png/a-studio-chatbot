import { Condition } from '@/lib/conditions';
import { ExperimentChatContext } from '@/lib/experimentKnowledge';
import {
  messageMentionsUnavailableBottom,
  messageMentionsUnavailableColor,
  messageMentionsUnavailableStyle,
  isCatalogColorInventoryQuestion,
  CATALOG_BOTTOM_SUMMARY,
  CATALOG_COLOR_SUMMARY,
} from '@/lib/catalogBoundaries';
import { getOutfit } from '@/lib/outfits';
import {
  extractChatPreferences,
  hasExplicitPreferences,
} from '@/lib/chatPreferences';
import {
  AMBIGUOUS_STYLE_TYPOS,
  isFashionRelated,
  isOffTopicForPreferences,
} from '@/lib/preferenceLanguage';

export type ResponseStep =
  | 'stylePreference'
  | 'bodyShape'
  | 'websitePreference'
  | 'koreanExperience'
  | 'usualStyle'
  | 'freeChat';

export interface ChatValidationResult {
  valid: boolean;
  rejectionMessage?: string;
}

const OFF_TOPIC_KEYWORDS = [
  '獸醫', '醫師', '醫生', '護士', '護理', '會計', '工程師', '程式', '寫程式',
  '天氣', '下雨', '晴天', '足球', '籃球', '棒球', '遊戲', '打電動', '玩遊戲', '打遊戲',
  '追劇', '唱歌', '煮飯', '做菜', '吐司', '吃東西', '想吃',
  '英雄聯盟', '電競', '手遊', '魔獸', '寶可夢', '傳說對決', '吃雞', '打lol', '打LOL',
];

const OFF_TOPIC_PATTERNS = [
  /\blol\b/i,
  /打\s*lol/i,
  /玩\s*lol/i,
];

const SHORT_STYLE_TERMS = [
  '美式', '韓系', '日系', '歐美', '休閒', '正式', '簡約', '街頭', '運動', '商務',
  '高冷', '帥氣', '甜美', '知性', '幹練', '專業', '自然', '親切', '俐落', '百搭',
  '日常', '寬鬆', 'oversize', 'oversized', '西裝', '學院', '復古', '潮流', '古裝', '漢服', '民族',
  '古著', 'vintage', 'Y2K', 'y2k', 'old money', 'quiet luxury', '商務休閒', '極簡', '通勤', '層次穿搭',
];

const BODY_SHAPE_TERMS = [
  '肚子', '腰腹', '腰', '腿', '肩', '手臂', '胸', '臀', '比例', '顯瘦', '顯高', '修飾',
];

const SPECIFIC_RELEVANCE_KEYWORDS = [
  '穿', '搭', '服', '裝', '衣', '褲', '裙', '鞋', '外套', '西裝', '襯衫', '針織', '領帶',
  '面試', '正式', '休閒', '簡約', '風格', '款式', '穿搭', '造型', '形象', '顯瘦',
  '顯高', '修飾', '身材', '身形', '比例', '腰', '肩', '腿', '手臂', '韓系', '韓風',
  '購買', '買過', '偏好', '網站', '瀏覽', '感覺', '專業', '穩重',
  '親切', '自然', '自信', '俐落', '時尚', '百搭', '日常', '商務', '合身',
  '寬鬆', '顏色', '色系', '黑白', '素色', '乾淨', '整齊', '得體', '場合', '公司',
  '主管', '印象', '氣質', '精神', '好看', '苗條', '帥', '美', '酷',
  '第一', '第二', '第三', '第四', '第五', '第六', '第七', '第八', '第九', '第十',
  'look', '套',
];

const UNCERTAIN_PHRASES = ['忘記', '忘了', '不記得', '記不得', '想不起', '不確定', '记不清'];

function isUncertainAnswer(normalized: string): boolean {
  return UNCERTAIN_PHRASES.some((phrase) => normalized.includes(phrase));
}

export function isUncertainUserAnswer(userInput: string): boolean {
  return isUncertainAnswer(userInput.trim());
}

function isNegativeKoreanExperienceAnswer(normalized: string): boolean {
  if (normalized === '沒有' || normalized === '无' || normalized === '沒') {
    return true;
  }
  return ['沒買', '不曾', '沒買過', '從未', '从未', '都沒有', '沒有買'].some((phrase) =>
    normalized.includes(phrase),
  );
}

export function getDeterministicAcknowledgment(
  step: ResponseStep,
  userInput: string,
  condition: Condition,
): string | null {
  const normalized = userInput.trim();

  if (step === 'freeChat' && /就是我選|不就是我選|我選的那套|我選的這套/.test(normalized)) {
    return applyTone(
      '你對這套搭配的熟悉度我理解。接下來我會把重點放在面試場合需要的正式感，以及你剛才提到的身形、色系偏好；完整推薦會在互動結束後的結果頁呈現，我們也可以繼續聊聊你想給面試官的印象。',
      condition,
    );
  }

  if (step === 'freeChat' && /直接推薦|立刻推薦|現在推薦|直接給結果|看結果/.test(normalized)) {
    return applyTone(
      '我可以幫你推薦，不過為了讓建議更符合你的面試需求，我想再多了解一點你的偏好。你可以說說你希望整體更正式、親和，還是更有個人風格嗎？',
      condition,
    );
  }

  if (step === 'koreanExperience') {
    if (isNegativeKoreanExperienceAnswer(normalized) || isUncertainAnswer(normalized)) {
      return applyTone(
        '了解，你過去沒有或較少購買韓系服飾，我會以容易接受且適合面試的韓系風格作為推薦方向。',
        condition,
      );
    }
  }

  if (step === 'websitePreference' && isUncertainAnswer(normalized)) {
    return applyTone(
      '了解，你還不太確定喜歡哪一套，我會根據你其他的穿搭需求來推薦。',
      condition,
    );
  }

  return null;
}

function matchesKeyword(normalized: string, keyword: string, step: ResponseStep): boolean {
  if (!normalized.includes(keyword)) {
    return false;
  }

  if (keyword === '喜歡' && (normalized.includes('不喜歡') || isUncertainAnswer(normalized))) {
    return false;
  }

  if (keyword === '有' && step === 'koreanExperience') {
    if (
      isNegativeKoreanExperienceAnswer(normalized) ||
      normalized.includes('不曾') ||
      isUncertainAnswer(normalized)
    ) {
      return false;
    }
  }

  if (keyword === '有' && step === 'websitePreference') {
    if (normalized.includes('沒有') || isUncertainAnswer(normalized)) {
      return false;
    }
  }

  return true;
}

const STEP_HINTS: Record<ResponseStep, string> = {
  stylePreference: '請描述你希望這套面試穿搭給人的感覺（例如：專業、親切、自信）。',
  bodyShape: '請說明你希望修飾或強調的身形部位（例如：腰線、比例、顯瘦）。',
  websitePreference: '請說明你對剛才瀏覽的 12 套穿搭是否有符合喜好的款式，以及原因。',
  koreanExperience: '請描述你過去購買韓系服飾的經驗（例如：有/沒有、經常或偶爾）。',
  usualStyle: '請描述你平時的服飾款式或穿搭風格（例如：簡約、正式、韓系）。',
  freeChat: '請聚焦在面試穿搭需求，例如風格、正式度、顏色、身形修飾或搭配困擾。',
};

const KEYWORD_RULES: Record<ResponseStep, { keywords: string[]; response: string }[]> = {
  stylePreference: [
    {
      keywords: ['專業', '穩重', '正式', '面試', '嚴肅'],
      response: '了解，你希望整體看起來更正式專業，我會把面試場合需要的穩重感納入考量。',
    },
    {
      keywords: ['親切', '自然', '柔和', '友善'],
      response: '了解，你希望給人親切自然的感覺，我會優先考量能降低距離感的搭配。',
    },
    {
      keywords: ['自信', '精神', '俐落', '幹練'],
      response: '了解，你希望展現自信俐落的形象，我會把這個需求納入推薦考量。',
    },
    {
      keywords: ['時尚', '設計', '潮流', '有型'],
      response: '了解，你希望兼具專業與時尚感，我會留意整體風格的協調性。',
    },
    {
      keywords: ['高冷', '帥氣', '酷'],
      response: '了解，你希望呈現帥氣、有個性的形象，我會把這個風格方向納入推薦考量。',
    },
  ],
  bodyShape: [
    {
      keywords: ['胖', '肉', '肚子', '腰', '壯', '豐滿'],
      response: '了解，你比較在意身形修飾，我會優先考量能讓整體線條更俐落的穿搭。',
    },
    {
      keywords: ['矮', '身高', '腿短', '比例', '修長', '顯高'],
      response: '了解，你比較在意身高比例，我會優先考量能讓視覺比例更修長的搭配。',
    },
    {
      keywords: ['瘦', '單薄', '撐不起'],
      response: '了解，你希望穿搭能讓整體看起來更有份量感，我會把這個需求納入考量。',
    },
    {
      keywords: ['肩', '手臂', '腿', '胸'],
      response: '了解，你希望在穿搭上修飾特定部位，我會把這個需求納入推薦考量。',
    },
  ],
  websitePreference: [
    {
      keywords: ['忘記', '忘了', '不記得', '想不起', '不確定'],
      response: '了解，你還不太確定喜歡哪一套，我會根據你其他的穿搭需求來推薦。',
    },
    {
      keywords: ['沒有', '不符', '不喜歡', '都不'],
      response: '了解，你覺得網站上的款式不太符合喜好，我會根據你的描述來調整推薦方向。',
    },
    {
      keywords: ['有', '符合', '不錯'],
      response: '了解，你有找到符合喜好的款式，我會參考你的偏好來進行推薦。',
    },
    {
      keywords: ['喜歡'],
      response: '了解，你有找到符合喜好的款式，我會參考你的偏好來進行推薦。',
    },
    {
      keywords: ['簡約', '正式', '休閒', '韓系'],
      response: '了解，你對網站穿搭有明確的風格偏好，我會把這些資訊納入推薦考量。',
    },
  ],
  koreanExperience: [
    {
      keywords: ['沒有', '沒買', '不曾', '從未', '不確定'],
      response:
        '了解，你過去沒有或較少購買韓系服飾，我會以容易接受且適合面試的韓系風格作為推薦方向。',
    },
    {
      keywords: ['偶爾', '有時', '少數'],
      response: '了解，你有一些韓系服飾經驗，我會在推薦時平衡熟悉感與面試需求。',
    },
    {
      keywords: ['有', '常買', '經常', '習慣'],
      response: '了解，你有韓系服飾的購買經驗，我會參考你熟悉的風格來推薦。',
    },
  ],
  usualStyle: [
    {
      keywords: ['簡約', '休閒', '百搭', '日常'],
      response: '了解，你平時偏好簡約休閒風格，我會嘗試找到與面試場合平衡的搭配。',
    },
    {
      keywords: ['正式', '俐落', '商務', '西裝'],
      response: '了解，你平時就偏好正式俐落的穿搭，我會朝這個方向提供推薦。',
    },
    {
      keywords: ['韓系', '寬鬆', 'oversize'],
      response: '了解，你偏好韓系風格，我會在面試穿搭需求下調整推薦方向。',
    },
    {
      keywords: ['美式', '歐美', '日系', '街頭', '運動', '古裝', '漢服'],
      response: '了解，你平時偏好這類風格，我會在面試穿搭需求下調整推薦方向。',
    },
    {
      keywords: ['沒有', '不固定', '看場合'],
      response: '了解，我會根據面試情境的需求來提供適合的穿搭推薦。',
    },
  ],
  freeChat: [
    {
      keywords: ['推薦', '建議', '面試', '穿搭'],
      response: '了解，我會依照你剛提到的需求提供面試穿搭建議，並持續和你一起調整方向。',
    },
    {
      keywords: ['顏色', '正式', '風格', '比例', '顯瘦'],
      response: '了解，你的需求很明確，我會依這些條件整理更適合你的面試穿搭方向。',
    },
  ],
};

function applyTone(response: string, condition: Condition): string {
  if (condition.anthropomorphism === 'low') {
    const quotedSegments: string[] = [];
    const protectedResponse = response.replace(/「[^」]*」/g, (quoted) => {
      const placeholder = `__QUOTED_${quotedSegments.length}__`;
      quotedSegments.push(quoted);
      return placeholder;
    });

    const neutralResponse = protectedResponse
      .replace(/^了解，/, '已記錄：')
      .replace(/依我們剛才的對話/g, '依目前對話內容')
      .replace(/我們可以/g, '可')
      .replace(/我們/g, '')
      .replace(/^我理解您喜歡這類風格，但/, '')
      .replace(/我會/g, '系統將')
      .replace(/我/g, '系統')
      .replace(/^抱歉，/, '提示：')
      .replace(/請再試一次/g, '請重新輸入');

    return neutralResponse.replace(
      /__QUOTED_(\d+)__/g,
      (_, index: string) => quotedSegments[Number(index)] ?? '',
    );
  }

  return response;
}

function normalizeUserInput(input: string): string {
  return input.trim().replace(/[吧呢啊喔哦～~!！。,.，]/g, '');
}

/** 明顯離題：遊戲、職業、天氣等。穿搭／風格詞即使夾雜也不當離題。 */
export function isClearlyOffTopic(userInput: string): boolean {
  const normalized = userInput.trim();
  if (!normalized) {
    return true;
  }

  if (isFashionRelated(normalized)) {
    return false;
  }

  const compact = normalizeUserInput(normalized);
  if (!compact) {
    return true;
  }

  if (OFF_TOPIC_KEYWORDS.some((keyword) => normalized.includes(keyword))) {
    return true;
  }

  if (OFF_TOPIC_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return true;
  }

  if (/^(.)\1{2,}$/.test(compact)) {
    return true;
  }

  return false;
}

/** 有穿搭／當前問題相關訊號：用於接受邊界有效回答（如古裝、第一套）。 */
export function hasOutfitRelevanceSignal(step: ResponseStep, userInput: string): boolean {
  const normalized = userInput.trim();
  if (!normalized || isClearlyOffTopic(normalized)) {
    return false;
  }

  if (isFashionRelated(normalized)) {
    return true;
  }

  if (matchesShortStyleTerm(normalized)) {
    return true;
  }

  if (
    (step === 'bodyShape' || step === 'stylePreference') &&
    matchesBodyShapeTerm(normalized)
  ) {
    return true;
  }

  if (getStepKeywords(step).some((keyword) => normalized.includes(keyword))) {
    return true;
  }

  return SPECIFIC_RELEVANCE_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

function matchesShortStyleTerm(normalized: string): boolean {
  const compact = normalizeUserInput(normalized).toLowerCase();
  return SHORT_STYLE_TERMS.some((term) => {
    const lower = term.toLowerCase();
    return compact === lower || compact.includes(lower) || lower.includes(compact);
  });
}

function matchesBodyShapeTerm(normalized: string): boolean {
  return BODY_SHAPE_TERMS.some((term) => normalized.includes(term));
}

function getStepKeywords(step: ResponseStep): string[] {
  return KEYWORD_RULES[step].flatMap((rule) => rule.keywords);
}

export function validateChatInput(
  step: ResponseStep,
  userInput: string,
  condition: Condition,
): ChatValidationResult {
  const normalized = userInput.trim();

  if (isClearlyOffTopic(normalized)) {
    const message =
      condition.anthropomorphism === 'high'
        ? `抱歉，「${normalized}」似乎與面試穿搭無關。${STEP_HINTS[step]}`
        : `輸入內容與面試穿搭無關。${STEP_HINTS[step]}`;
    return { valid: false, rejectionMessage: applyTone(message, condition) };
  }

  if (hasOutfitRelevanceSignal(step, normalized)) {
    return { valid: true };
  }

  const message =
    condition.anthropomorphism === 'high'
      ? `抱歉，我不太確定這是否與穿搭有關。${STEP_HINTS[step]}`
      : `輸入內容無法判斷為穿搭相關。${STEP_HINTS[step]}`;
  return { valid: false, rejectionMessage: applyTone(message, condition) };
}

const ACCESSORY_PATTERN =
  /項鍊|耳環|戒指|手錶|墨鏡|太陽眼鏡|帽子|圍巾|包包|鞋|球鞋|皮鞋|高跟|靴|配件|銀飾|金飾/;

type SimpleHistory = Array<{ sender: 'user' | 'bot'; message: string }>;

function shouldAskFallbackQuestion(
  _condition: Condition,
  _conversationHistory: SimpleHistory,
): boolean {
  // 主動性只由需求整理事件呈現，一般回覆不再因 High 多問一題。
  return false;
}

function appendFallbackQuestion(
  base: string,
  question: string,
  condition: Condition,
  conversationHistory: SimpleHistory,
): string {
  return shouldAskFallbackQuestion(condition, conversationHistory)
    ? `${base}${question}`
    : base;
}

function userSaidNoMorePreferences(userMessages: string[]): boolean {
  return userMessages.some((message) =>
    /沒有其他偏好|沒有特別偏好|沒別的了|沒有了|這樣就好|沒有其他/.test(message),
  );
}

function buildNextMissingInfoQuestion(
  userMessages: string[],
): string {
  if (userSaidNoMorePreferences(userMessages)) {
    return '';
  }
  const preferences = extractChatPreferences(userMessages);
  const knowsColor =
    Boolean(preferences.likedColorFamily) ||
    preferences.likedColors.length > 0 ||
    preferences.dislikedColors.length > 0 ||
    Boolean(preferences.dislikedColorFamily);
  const knowsFormality = preferences.wantsFormal || preferences.wantsLessFormal;
  const knowsFit =
    preferences.preferredFitLevels.length > 0 ||
    preferences.avoidedFitLevels.length > 0 ||
    preferences.softAvoidFitLevels.length > 0;

  if (!hasExplicitPreferences(preferences)) {
    return '你目前比較在意面試穿著的正式程度、顏色，還是版型呢？';
  }
  if (!knowsColor) {
    return '你已經說明風格方向；目前還沒提到色系，有偏好的深色或淺色嗎？';
  }
  if (!knowsFit && knowsColor) {
    return '';
  }
  if (knowsFormality && knowsColor) {
    return '';
  }
  return '';
}

/** 高擬人化備援回覆輪替句型：語氣自然、避免制式「了解～／我記住了」；資訊量與低 AN 對齊。 */
const HIGH_ACK_VARIANTS: Array<(topic: string) => string> = [
  (topic) => `「${topic}」這點收到了。`,
  (topic) => `好，關於「${topic}」我這邊有記下。`,
  (topic) => `嗯，你剛說的「${topic}」，之後會一併考慮。`,
];

/** 無 OpenAI 時的自由對話備援，不做關鍵字篩選。 */
export function generateFreeChatFallbackReply(
  userInput: string,
  condition: Condition,
  experimentContext?: ExperimentChatContext,
  conversationHistory: SimpleHistory = [],
): string {
  const trimmed = userInput.trim();
  const topic = trimmed.length > 40 ? `${trimmed.slice(0, 40)}…` : trimmed;
  const userMessages = [
    ...conversationHistory
      .filter((entry) => entry.sender === 'user')
      .map((entry) => entry.message),
    trimmed,
  ];

  if (ACCESSORY_PATTERN.test(trimmed)) {
    return applyTone(
      '本網站目前僅提供上衣與下裝（及套裝內含的領帶等）組合建議，不包含配件。我們可以專注在面試服裝的版型、顏色與正式度。',
      condition,
    );
  }

  for (const typo of AMBIGUOUS_STYLE_TYPOS) {
    if (trimmed.includes(typo.typed) && !trimmed.includes(typo.typed === '韓式' ? '韓系' : '簡約')) {
      return applyTone(typo.question, condition);
    }
  }

  if (isOffTopicForPreferences(trimmed) || isClearlyOffTopic(trimmed)) {
    return applyTone(
      condition.anthropomorphism === 'high'
        ? '這次我主要是幫你準備面試穿搭。我們先把穿搭需求確認完整。'
        : '本題與面試穿搭無關。請改描述風格、正式度、顏色或版型需求。',
      condition,
    );
  }

  if (userSaidNoMorePreferences(userMessages)) {
    return applyTone(
      condition.anthropomorphism === 'high'
        ? '了解，目前這些資訊已經足夠，我不會再追問其他偏好。'
        : '已記錄：目前沒有其他偏好。',
      condition,
    );
  }

  const unavailableColor = messageMentionsUnavailableColor(trimmed);
  if (unavailableColor) {
    return applyTone(
      appendFallbackQuestion(
        `本網站目前的 12 套面試穿搭沒有${unavailableColor}單品；現有色系以${CATALOG_COLOR_SUMMARY}為主。可從現有搭配中選擇符合面試需求的方向。`,
        '你想優先呈現乾淨俐落，還是穩重專業的印象呢？',
        condition,
        conversationHistory,
      ),
      condition,
    );
  }

  const unavailableBottom = messageMentionsUnavailableBottom(trimmed);
  if (unavailableBottom) {
    return applyTone(
      appendFallbackQuestion(
        `本網站目前沒有${unavailableBottom}這類單品；現有下裝以${CATALOG_BOTTOM_SUMMARY}為主。可改從這些現有褲型／裙裝選擇面試搭配。`,
        '你比較想選牛仔褲、西褲、寬褲，還是及膝裙呢？',
        condition,
        conversationHistory,
      ),
      condition,
    );
  }

  // 庫存「有」的項目：避免 fallback 也誤說沒有
  if (/淺色/.test(trimmed) && /喜歡|想要|偏好|想穿|有沒有/.test(trimmed)) {
    return applyTone(
      '了解，你比較偏好淺色；網站有白色、米白、淺藍等淺色單品，可用於面試搭配。',
      condition,
    );
  }

  if (/深色/.test(trimmed) && /喜歡|想要|偏好|想穿|有沒有/.test(trimmed)) {
    return applyTone(
      '了解，你比較偏好深色；網站有黑色、深灰、深藍、深棕等深色單品，可用於面試搭配。',
      condition,
    );
  }

  if (
    /喜歡|想要|偏好|想穿|有沒有/.test(trimmed) &&
    /棕色|咖啡色|深棕/.test(trimmed) &&
    !messageMentionsUnavailableColor(trimmed)
  ) {
    return applyTone(
      appendFallbackQuestion(
        '已記錄棕色／咖啡色系偏好；網站有咖啡色、深棕等單品，可用於面試搭配。',
        '你希望整體偏穩重，還是柔和一些呢？',
        condition,
        conversationHistory,
      ),
      condition,
    );
  }

  if (
    /喜歡|想要|偏好|想穿|有沒有/.test(trimmed) &&
    /裙/.test(trimmed) &&
    !/迷你裙|長裙|拖地裙|百褶裙|短裙/.test(trimmed) &&
    !messageMentionsUnavailableBottom(trimmed)
  ) {
    return applyTone(
      appendFallbackQuestion(
        '已記錄裙裝偏好；網站有及膝裙的面試搭配。',
        '你希望呈現專業俐落，還是柔和親和的印象呢？',
        condition,
        conversationHistory,
      ),
      condition,
    );
  }

  // 僅明確詢問現有／可選／庫存色系時固定回完整清單
  if (isCatalogColorInventoryQuestion(trimmed)) {
    return applyTone(
      appendFallbackQuestion(
        `目前網站這 12 套面試穿搭的色系包含：${CATALOG_COLOR_SUMMARY}。`,
        '你對其中哪一個色系特別有興趣呢？',
        condition,
        conversationHistory,
      ),
      condition,
    );
  }

  if (messageMentionsUnavailableStyle(trimmed)) {
    return applyTone(
      `我理解您喜歡這類風格，但本網站 12 套面試穿搭以韓系、半正式與俐落正式為主，沒有賽車風或街頭龐克等單品。我們可以從現有色系與版型中，找適合面試、又能表現您個人用心的搭配方向。`,
      condition,
    );
  }

  if (/還行|好像還行|算可以|行呀|可以呀|好啊|沒問題/.test(trimmed) && trimmed.length <= 10) {
    return applyTone(
      appendFallbackQuestion(
        '了解，這表示目前可以接受，但不會把它視為強烈偏好。',
        buildNextMissingInfoQuestion(userMessages),
        condition,
        conversationHistory,
      ),
      condition,
    );
  }

  if (/不知道|我穿都可以|都可以|都行|沒差|無所謂|隨便/.test(trimmed)) {
    return applyTone(
      appendFallbackQuestion(
        '了解，目前沒有記錄成特定的正向穿搭偏好。',
        buildNextMissingInfoQuestion(userMessages),
        condition,
        conversationHistory,
      ),
      condition,
    );
  }

  if (/約會|咖啡廳|聚餐|旅遊|麥當勞|晚餐|午餐|早餐|肚子餓|吃什麼|想吃/.test(trimmed)) {
    return applyTone(
      '題外話可以簡短聊一下；這次諮詢仍以完成面試穿搭選擇為主。我們可以繼續確認正式度、色系或版型。',
      condition,
    );
  }

  if (experimentContext && /推薦|推薦什麼|會推薦|穿什麼/.test(trimmed)) {
    const final = getOutfit(experimentContext.finalRecommendedOutfit);
    if (final) {
      return applyTone(
        `依我們剛才的對話，結果頁會為你呈現「${final.outfitName}」這類方向的面試搭配；詳細內容請在互動結束後查看推薦結果。`,
        condition,
      );
    }
  }

  // 可解釋性、雙面訊息與主動追問都不在一般聊天呈現；高低組資訊量相同，只差擬人化語氣。
  let reply =
    condition.anthropomorphism === 'high'
      ? HIGH_ACK_VARIANTS[(userMessages.length - 1) % HIGH_ACK_VARIANTS.length](topic)
      : `已記錄：「${topic}」。`;

  const nextQuestion = buildNextMissingInfoQuestion(userMessages);
  if (nextQuestion) {
    reply = appendFallbackQuestion(
      reply,
      nextQuestion,
      condition,
      conversationHistory,
    );
  }

  return applyTone(reply, condition);
}

export function generateAcknowledgment(
  step: ResponseStep,
  userInput: string,
  condition: Condition,
): string {
  if (condition.proactivity === 'low') {
    const shortReply =
      condition.anthropomorphism === 'high'
        ? '了解，已記下你的回答。'
        : '已記錄使用者輸入。';
    return applyTone(shortReply, condition);
  }

  const deterministic = getDeterministicAcknowledgment(step, userInput, condition);
  if (deterministic) {
    return deterministic;
  }

  const rules = KEYWORD_RULES[step];
  const normalized = userInput.trim();

  for (const rule of rules) {
    if (rule.keywords.some((keyword) => matchesKeyword(normalized, keyword, step))) {
      return applyTone(rule.response, condition);
    }
  }

  const fallback =
    condition.anthropomorphism === 'high'
      ? `了解，我會將你提到的「${userInput}」納入穿搭推薦考量。`
      : `已記錄使用者輸入：「${userInput}」。系統將納入推薦分析。`;

  return fallback;
}

export const CHAT_PROMPTS: Record<
  ResponseStep,
  { question: string; answerKey: keyof import('@/lib/dataRecorder').ParticipantAnswers; nextStep: string }
> = {
  stylePreference: {
    question: '你希望這套面試穿搭給人什麼感覺？',
    answerKey: 'stylePreferenceInput',
    nextStep: 'bodyShape',
  },
  bodyShape: {
    question: '你在面試穿搭上比較希望修飾或強調哪個部分？',
    answerKey: 'bodyShapeInput',
    nextStep: 'websitePreference',
  },
  websitePreference: {
    question: '您剛剛瀏覽的網站穿搭中，有沒有符合您喜好的款式？請說明原因。',
    answerKey: 'websitePreferenceInput',
    nextStep: 'koreanExperience',
  },
  koreanExperience: {
    question: '您過去是否購買過韓系服飾？請簡單描述您的經驗。',
    answerKey: 'koreanClothingExperienceInput',
    nextStep: 'usualStyle',
  },
  usualStyle: {
    question: '請描述您平時較常購買的服飾款式或穿搭風格。',
    answerKey: 'usualStyleInput',
    nextStep: 'recommendation',
  },
  freeChat: {
    question: '請自由描述你的面試穿搭需求。',
    answerKey: 'usualStyleInput',
    nextStep: 'freeChat',
  },
};
