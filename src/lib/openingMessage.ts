import { Condition } from '@/lib/conditions';
import { ChatMessage } from '@/lib/dataRecorder';

/** 正式聊天室第一則開場訊息（高低 AN 時機相同；內容只差語氣）。 */
export function buildOpeningChatMessage(condition: Condition): ChatMessage {
  return {
    step: 'freeChat',
    sender: 'bot',
    message: condition.greetingText,
    timestamp: new Date().toISOString(),
    kind: 'opening',
    replySource: 'program_fixed',
  };
}

export function chatLogHasOpeningMessage(chatLog: ChatMessage[]): boolean {
  return chatLog.some((message) => message.kind === 'opening');
}
