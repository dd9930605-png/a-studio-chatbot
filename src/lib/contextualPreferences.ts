/**
 * 把「專業吧」「黑色」這類承接上一則顧問問題的短答，
 * 還原成可供既有擷取規則理解的完整偏好句。
 * 不改加扣分公式；只補齊短答與前文的連結。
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

export function detectBotPreferenceTopic(botMessage: string): PreferenceTopic {
  const text = botMessage.trim();
  if (!text) return 'unknown';
  if (/下裝|牛仔褲|西褲|寬褲|裙子|裙裝|褲裝/.test(text)) return 'bottom';
  if (/版型|合身|寬鬆|oversized|修身/.test(text)) return 'fit';
  if (/顏色|色系|深色|淺色|黑白|什麼色/.test(text)) return 'color';
  if (/正式程度|太正式|正式一點|正式感|不要太正式/.test(text)) return 'formality';
  if (/印象|感覺|給人|專業|親和|俐落|簡約|穩重/.test(text)) return 'impression';
  return 'unknown';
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

/**
 * 若短答明顯是在回答上一則顧問問題，補上偏好動詞／完整標籤；
 * 否則原樣回傳，讓既有擷取規則自行處理。
 */
export function expandShortPreferenceReply(userMessage: string, previousBotMessage: string): string {
  const trimmed = userMessage.trim();
  if (!trimmed) return trimmed;

  // 已有明確偏好語言或夠長的描述，不改寫
  if (trimmed.length > 24) return trimmed;
  if (/喜歡|不喜歡|想要|不想|不要|偏好|希望呈現|希望正式|太正式/.test(trimmed) && trimmed.length > 8) {
    return trimmed;
  }
  if (/不知道|沒想法|都可以|都行|沒差|隨便|無所謂/.test(trimmed)) {
    return trimmed;
  }

  const topic = detectBotPreferenceTopic(previousBotMessage);
  const bare = trimmed.replace(/[。．\.！!？?\s]/g, '');

  const colorMatch = bare.match(new RegExp(`^(${COLOR_TOKEN})$`));
  if (colorMatch && (topic === 'color' || topic === 'unknown' || topic === 'impression')) {
    return `喜歡${colorMatch[1]}`;
  }

  if (/^(不要|不想要|不喜歡)?(太)?正式(一點|一點的|的)?(就好|即可)?$/.test(bare)) {
    if (bare.includes('不要') || bare.includes('不想') || bare.includes('不喜歡')) {
      return '不要太正式';
    }
    return '希望正式一點';
  }
  if (/^(適中|中等|普通)(就好|即可)?$/.test(bare)) {
    return '正式程度適中';
  }

  if (/^(專業|專業穩重|穩重)(吧|喔|呀|啦|～|~)?$/.test(bare)) {
    return '希望呈現專業穩重';
  }
  if (/^(親和|親和自然|自然|親切)(吧|喔|呀|啦|～|~)?$/.test(bare)) {
    return '希望呈現親和自然';
  }
  if (/^(簡約|簡約俐落|俐落|乾淨俐落)(吧|喔|呀|啦|～|~)?$/.test(bare)) {
    return '希望呈現簡約俐落';
  }

  if (topic === 'bottom' || topic === 'unknown') {
    if (/^(牛仔褲|牛仔)(吧|好了|好)?$/.test(bare)) return '喜歡牛仔褲';
    if (/^(西褲|西裝褲)(吧|好了|好)?$/.test(bare)) return '喜歡西褲';
    if (/^(寬褲)(吧|好了|好)?$/.test(bare)) return '喜歡寬褲';
    if (/^(裙子|裙裝|及膝裙)(吧|好了|好)?$/.test(bare)) return '喜歡裙子';
    if (/^(褲子|褲裝)(吧|好了|好)?$/.test(bare)) return '喜歡褲裝';
  }

  if (topic === 'fit') {
    if (/^(合身|修身|俐落)(一點|點)?$/.test(bare)) return '偏好合身一點的版型';
    if (/^(寬鬆|寬一點)(一點|點)?$/.test(bare)) return '偏好寬鬆一點的版型';
  }

  return trimmed;
}

/** 依聊天紀錄順序，產出給偏好擷取用的使用者訊息（已還原短答）。 */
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
