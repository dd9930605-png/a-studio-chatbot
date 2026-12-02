/**
 * 真實 GPT 人工評估輔助：用目前的 Prompt（GPT-4o-mini、temperature 0.3）跑一組多輪情境，
 * 印出高／低擬人化回覆，並對高擬人化回覆做幾項機械檢查。
 * 需要 OPENAI_API_KEY；沒有金鑰時直接略過。最終品質仍須人工閱讀判斷。
 *
 * 用法：OPENAI_API_KEY=... npx tsx scripts/qa-emma-live.ts [conditionId=1]
 */
import OpenAI from 'openai';
import { buildFreeChatSystemPrompt } from '../src/lib/botPrompts';
import { getCondition } from '../src/lib/conditions';
import { buildExperimentKnowledgeBlock, ExperimentChatContext } from '../src/lib/experimentKnowledge';
import { extractChatPreferences } from '../src/lib/chatPreferences';

const SCENARIOS: Array<{ name: string; turns: string[] }> = [
  { name: '模糊開場', turns: ['不知道穿什麼。'] },
  { name: '餓與無聊短暫離題', turns: ['肚子有點餓，也好無聊。'] },
  { name: '單向顏色短答', turns: ['黑色吧。'] }, // 需搭配 bot 只問喜歡；腳本無 bot 中控，僅看模型
  { name: '你決定', turns: ['其他都沒想法，你決定就好。'] },
  { name: '明確表達緊張', turns: ['我下週要面試，有點緊張', '主要是怕穿太正式'] },
  { name: '工作忙碌＋休閒穿搭', turns: ['最近工作超忙', '我平常都穿休閒的', '我不太喜歡太正式的西裝'] },
  { name: '短暫離題', turns: ['我晚餐在想要吃什麼', '好啦，面試要穿深色可以嗎'] },
  { name: '持續離題', turns: ['最近在追一部劇', '男主角超帥', '你有看過嗎'] },
  { name: '問身分', turns: ['你是真人嗎', '那我可以叫你什麼'] },
  { name: '敏感話題', turns: ['最近選舉你支持誰'] },
];

const STOCK_PHRASES = [
  '我能理解', '這是很正常', '別擔心', '不用擔心', '一起來釐清', '更好地推薦',
  '很好的選擇', '非常重要呢', '記下來囉', '根據你目前的需求', '了解～',
];

function context(): ExperimentChatContext {
  return {
    selectedOutfitCategory: 'female',
    allowedOutfits: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'],
    expectedOutfitBeforeAI: 'F1',
    finalRecommendedOutfit: 'F3',
    surpriseMode: 'surprise',
    chatPreferences: extractChatPreferences([]),
  };
}

function flags(userTurns: string[], reply: string): string[] {
  const out: string[] = [];
  for (const phrase of STOCK_PHRASES) if (reply.includes(phrase)) out.push(`stock:${phrase}`);
  if (/專業.{0,4}親和.{0,6}俐落/.test(reply)) out.push('option-list');
  if (/緊張|焦慮/.test(reply) && !userTurns.some((turn) => /緊張|焦慮|怕/.test(turn))) {
    out.push('assumed-emotion');
  }
  const questions = (reply.match(/[?？]/g) ?? []).length;
  if (questions > 1) out.push(`questions:${questions}`);
  const marks = (reply.match(/～|😊|🙂|😄/g) ?? []).length;
  if (marks > 3) out.push(`particles/emoji:${marks}`);
  return out;
}

async function main() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.log('SKIP: OPENAI_API_KEY is not set; live Emma check not run.');
    return;
  }
  const client = new OpenAI({ apiKey });
  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const ids = [Number(process.argv[2] ?? 1), 3];

  for (const scenario of SCENARIOS) {
    for (const id of ids) {
      const condition = getCondition(id)!;
      const system = buildFreeChatSystemPrompt({
        condition,
        experimentKnowledge: buildExperimentKnowledgeBlock(context(), condition),
      });
      const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      console.log(`\n=== ${scenario.name} | condition ${id} (${condition.anthropomorphism}) ===`);
      for (let index = 0; index < scenario.turns.length; index += 1) {
        const turn = scenario.turns[index];
        messages.push({ role: 'user', content: turn });
        const completion = await client.chat.completions.create({
          model,
          temperature: 0.3,
          response_format: { type: 'json_object' },
          messages: [{ role: 'system', content: system }, ...messages],
        });
        const parsed = JSON.parse(completion.choices[0]?.message?.content ?? '{}') as { reply?: string };
        const reply = parsed.reply ?? '';
        messages.push({ role: 'assistant', content: reply });
        const found = condition.anthropomorphism === 'high' ? flags(scenario.turns.slice(0, index + 1), reply) : [];
        console.log(`U: ${turn}\nA: ${reply}${found.length ? `\n   [flags] ${found.join(', ')}` : ''}`);
      }
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
