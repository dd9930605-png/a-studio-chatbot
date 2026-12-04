/**
 * 把承接上一則顧問問題的短答，還原成可供既有擷取規則理解的句子。
 * 不改加扣分公式；歧義時不猜測正負偏好。
 */
import { ChatMessage } from '@/lib/dataRecorder';

export type PreferenceTopic =
  | 'impression'
  | 'formality'
  | 'color'
  | 'fit'
  | 'bottom'
  | 'unknown';

const COLOR_TOKEN =
  '黑色|白色|米白|米色|灰色|深灰|藍色|淺藍|深藍|棕色|咖啡色|深棕|深色|淺色|中性色';

const PARTICLE_TAIL = /[吧喔哦耶呀啦呢啊哈～~]+$/;

export function detectBotPreferenceTopic(botMessage: string): PreferenceTopic {
  const text = botMessage.trim();
  if (!text) return 'unknown';
  if (/下裝|牛仔褲|西褲|寬褲|裙子|裙裝|褲裝/.test(text)) return 'bottom';
  if (/版型|合身|寬鬆|oversized|修身/.test(text)) return 'fit';
  if (/顏色|色系|深色|淺色|黑白|什麼色/.test(text)) return 'color';
  if (
    /正式程度|太正式|正式一點|正式感|不要太正式|偏正式|正式還是|還是輕鬆|輕鬆還是|正式或輕鬆|輕鬆或正式/.test(
      text,
    )
  ) {
    return 'formality';
  }
  if (/印象|感覺|給人|專業|親和|俐落|簡約|穩重|帥|帥氣/.test(text)) return 'impression';
  return 'unknown';
}

/** 上一則同時問「喜歡」與「避開／不要」時，短答不可直接猜正負向。 */
export function isAmbiguousPolarityQuestion(botMessage: string): boolean {
  const text = botMessage.trim();
  if (!text) return false;
  const asksLike = /喜歡|偏好|想要|中意/.test(text);
  const asksAvoid = /避開|避免|不喜歡|不要的|不想要|想避開/.test(text);
  return asksLike && asksAvoid;
}

function lastBotMessageBefore(
  chatLog: Array<Pick<ChatMessage, 'sender' | 'message' | 'kind'>>,
  userIndex: number,
): string {
  for (let i = userIndex - 1; i >= 0; i -= 1) {
    const entry = chatLog[i];
    if (!entry || entry.sender !== 'bot') continue;
    if (entry.kind === 'proSummaryCta') continue;
    return entry.message;
  }
  return '';
}

function normalizeColloquialColor(token: string): string | null {
  const map: Record<string, string> = {
    黑的: '黑色',
    白的: '白色',
    灰的: '灰色',
    深的: '深色',
    淺的: '淺色',
    黑: '黑色',
    白: '白色',
  };
  if (map[token]) return map[token];
  if (new RegExp(`^(?:${COLOR_TOKEN})$`).test(token)) return token;
  return null;
}

function stripSpeechParticles(text: string): string {
  return text
    .replace(/[。．\.！!？?\s]/g, '')
    .replace(PARTICLE_TAIL, '')
    .replace(/的$/g, ''); // 白的 → 白；再交給 colloquial map；黑色的 → 黑色
}

export interface AmbiguousShortReply {
  userMessage: string;
  previousBotMessage: string;
  mentioned: string;
  topic: PreferenceTopic;
}

/**
 * 若短答明顯是在回答上一則顧問問題，補上偏好動詞／完整標籤。
 * 上一則問題正負向並存時：不改寫、不寫入偏好（由呼叫端提示 GPT 確認）。
 */
export function expandShortPreferenceReply(userMessage: string, previousBotMessage: string): string {
  const trimmed = userMessage.trim();
  if (!trimmed) return trimmed;

  if (trimmed.length > 24) return trimmed;
  if (/喜歡|不喜歡|想要|不想|不要|偏好|希望呈現|希望正式|太正式/.test(trimmed) && trimmed.length > 8) {
    return trimmed;
  }
  if (/不知道|沒想法|都可以|都行|沒差|隨便|無所謂|你決定|你幫我|幫我選|你看/.test(trimmed)) {
    return trimmed;
  }
  // 「還是白色好了」／「灰色好了」：明確改選或選定，可還原成喜歡
  const switchColor = trimmed.match(
    new RegExp(`(?:還是\\s*)?(${COLOR_TOKEN}|白的|黑的|灰的|深的|淺的)\\s*好了`),
  );
  if (switchColor) {
    const color = normalizeColloquialColor(stripSpeechParticles(switchColor[1])) ?? switchColor[1];
    return `喜歡${color}`;
  }
  if (/說錯|講錯|改成/.test(trimmed) && trimmed.length > 4 && !/(黑|白|灰|深|淺|色)/.test(trimmed)) {
    return trimmed;
  }
  if (/不要.+了/.test(trimmed) && trimmed.length > 4) {
    return trimmed;
  }

  const topic = detectBotPreferenceTopic(previousBotMessage);
  const bare = stripSpeechParticles(trimmed);

  // 明確否定色／物：保留原句讓既有負向規則處理
  if (/^(不要|不想要|不喜歡|別)(再)?/.test(bare)) {
    return trimmed;
  }

  const color = normalizeColloquialColor(bare);
  if (color) {
    if (isAmbiguousPolarityQuestion(previousBotMessage)) {
      // 不猜測：維持原句，偏好擷取不會寫入喜歡／不喜歡
      return trimmed;
    }
    if (topic === 'color' || topic === 'unknown') {
      return `喜歡${color}`;
    }
  }

  if (/^(不要|不想要|不喜歡)?(太)?正式(一點|點|些)?(就好|即可)?$/.test(bare)) {
    if (/不要|不想|不喜歡/.test(bare)) return '不要太正式';
    return '希望正式一點';
  }
  if (/^(適中|中等|普通)(就好|即可)?$/.test(bare)) {
    return '正式程度適中';
  }
  if (/^(輕鬆|休閒|隨便一點)(一點|點|些|些的)?$/.test(bare)) {
    if (topic === 'formality' || topic === 'unknown') return '不要太正式';
  }

  // 印象短答：用「感覺／形象」句，降低被正式度關鍵字誤收的機率
  if (/^(專業|專業穩重|穩重)(一點|點)?$/.test(bare)) {
    return '希望給人的感覺偏專業穩重';
  }
  if (/^(親和|親和自然|自然|親切)(一點|點)?$/.test(bare)) {
    return '希望給人的感覺偏親和自然';
  }
  if (/^(簡約|簡約俐落|俐落|乾淨俐落|帥|帥氣|有型)(一點|點)?$/.test(bare)) {
    return '希望給人的感覺偏簡約俐落';
  }

  if (/^(牛仔褲|牛仔)$/.test(bare)) return '喜歡牛仔褲';
  if (/^(西褲|西裝褲)$/.test(bare)) return '喜歡西褲';
  if (/^寬褲$/.test(bare)) return '喜歡寬褲';
  if (/^(裙子|裙裝|及膝裙)$/.test(bare)) return '喜歡裙子';
  if (/^(褲子|褲裝)$/.test(bare)) return '喜歡褲裝';
  if (/^(不要|不喜歡|別)(穿)?裙子$/.test(bare) || bare === '不要裙子') return '不要裙子';

  if (/^(合身|修身)(一點|點|些)?$/.test(bare)) return '偏好合身一點的版型';
  if (/^(寬鬆|寬)(一點|點|些)?$/.test(bare)) return '偏好寬鬆一點的版型';

  return trimmed;
}

/** 偵測「上一則雙向問句 + 本則短色詞」的歧義，供 Prompt／狀態使用。 */
export function detectAmbiguousShortReplies(
  chatLog: Array<Pick<ChatMessage, 'sender' | 'message' | 'kind'>>,
): AmbiguousShortReply[] {
  const found: AmbiguousShortReply[] = [];
  for (let index = 0; index < chatLog.length; index += 1) {
    const entry = chatLog[index];
    if (!entry || entry.sender !== 'user') continue;
    const previousBot = lastBotMessageBefore(chatLog, index);
    if (!isAmbiguousPolarityQuestion(previousBot)) continue;
    const bare = stripSpeechParticles(entry.message.trim());
    const color = normalizeColloquialColor(bare);
    if (!color) continue;
    // 已有明確正負向就不算歧義
    if (/喜歡|不喜歡|不要|想要|避開/.test(entry.message)) continue;
    found.push({
      userMessage: entry.message,
      previousBotMessage: previousBot,
      mentioned: color,
      topic: 'color',
    });
  }
  return found;
}

export function contextualizeUserMessagesForPreferences(
  chatLog: Array<Pick<ChatMessage, 'sender' | 'message' | 'kind'>>,
): string[] {
  const result: string[] = [];
  for (let index = 0; index < chatLog.length; index += 1) {
    const entry = chatLog[index];
    if (!entry || entry.sender !== 'user') continue;
    const previousBot = lastBotMessageBefore(chatLog, index);
    result.push(expandShortPreferenceReply(entry.message, previousBot));
  }
  return result;
}
