/**
 * 自由對話階段建議自然探索的諮詢維度。
 * 供 system prompt 使用：引導 AI 像顧問聊天，而非逐題審問或推銷 Look。
 */
export interface ChatConsultationTheme {
  id: string;
  label: string;
  explore: string;
  exampleTopics: string[];
  mapsToAnswerField?: string;
}

export const CHAT_CONSULTATION_THEMES: ChatConsultationTheme[] = [
  {
    id: 'interviewImpression',
    label: '面試印象',
    explore: '想給面試官什麼感覺、什麼形象',
    exampleTopics: ['專業穩重', '親和友善', '俐落自信', '自然不刻意'],
    mapsToAnswerField: 'stylePreferenceInput',
  },
  {
    id: 'bodyConcern',
    label: '身形修飾',
    explore: '希望修飾或強調的身形部位、穿著困擾',
    exampleTopics: ['顯高顯瘦', '腰線比例', '肩寬', '腿長', '整體份量感'],
    mapsToAnswerField: 'bodyShapeInput',
  },
  {
    id: 'browsingFeel',
    label: '瀏覽感受',
    explore: '對剛才網站 12 套穿搭的整體感受（用風格語言，不強迫點名 Look）',
    exampleTopics: ['喜歡簡約還是正式', '有沒有方向', '還在猶豫', '偏好色系'],
    mapsToAnswerField: 'websitePreferenceInput',
  },
  {
    id: 'koreanFamiliarity',
    label: '韓系經驗',
    explore: '過去是否購買或穿過韓系服飾',
    exampleTopics: ['常買', '偶爾', '沒買過', '不太確定'],
    mapsToAnswerField: 'koreanClothingExperienceInput',
  },
  {
    id: 'usualStyle',
    label: '平時風格',
    explore: '平常穿衣習慣與偏好',
    exampleTopics: ['休閒', '正式', '黑白灰', '韓系', '簡約', '沒有固定風格'],
    mapsToAnswerField: 'usualStyleInput',
  },
  {
    id: 'moodConcern',
    label: '心情與擔憂',
    explore: '面試前的情緒、焦慮、對穿搭沒信心等',
    exampleTopics: ['緊張', '沒想法', '怕太正式', '怕太隨便', '不確定什麼適合'],
  },
];

export function buildConsultationThemesBlock(): string {
  const themeLines = CHAT_CONSULTATION_THEMES.map(
    (theme) =>
      `- **${theme.label}**：${theme.explore}（例如：${theme.exampleTopics.join('、')}）`,
  ).join('\n');

  return `### 建議自然探索的諮詢維度（軟性參考，非必填清單）
${themeLines}

#### 如何使用這些維度
- 這些維度是心裡的參考方向，**不是**要依序完成的問卷，也不要求在限定時間內湊滿幾個。
- 優先跟隨使用者**當下想聊的話題**；他若只想聊心情或生活，就先承接。
- 要不要補問、問哪一個面向，一律依「背景需求狀態」的對話決策：資訊不足時最多自然問一個尚缺的重要面向；資訊已足夠時不要為了這些維度繼續追問。
- 主動性高低**不改變**一般聊天的問題數量、資訊量或是否追問；需求整理由網頁事件負責。
- 探索時用**風格語言**，不要變成推銷特定 Look 編號；對使用者說話時不要把括號裡的例子念成選項清單。`;
}
