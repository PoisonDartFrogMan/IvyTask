const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];
const MAX_PARSED_TASKS = 20;

/**
 * Format a Date object into local YYYY-MM-DD and Japanese weekday label.
 * @param {Date} [date]
 * @returns {{ ymd: string, weekday: string, formatted: string }}
 */
export function formatLocalDateYMD(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const weekday = `(${WEEKDAYS_JA[d.getDay()]})`;
  const ymd = `${y}-${m}-${day}`;
  return {
    ymd,
    weekday,
    formatted: `${ymd} ${weekday}`
  };
}

/**
 * Validate YYYY-MM-DD string including strict calendar round-trip check.
 * Rejects impossible dates like 2026-02-30.
 * @param {unknown} str
 * @returns {boolean}
 */
export function isValidYMD(str) {
  if (typeof str !== 'string') return false;
  const trimmed = str.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

/**
 * Build the Japanese multimodal prompt for extracting actionable CoralDesk tasks
 * from email text and/or email screenshots.
 * @param {object} params
 * @param {string} [params.mailText]
 * @param {Array<{id: string, name: string}>} [params.labels]
 * @param {Date} [params.todayDate]
 * @param {boolean} [params.hasImages]
 * @returns {string}
 */
export function buildMailTaskPrompt({
  mailText = '',
  labels = [],
  todayDate = new Date(),
  hasImages = false
} = {}) {
  const { formatted: todayFormatted, ymd: todayYmd } = formatLocalDateYMD(todayDate);
  const safeLabels = Array.isArray(labels)
    ? labels
        .filter((l) => l && typeof l.id === 'string' && typeof l.name === 'string')
        .map((l) => ({ id: l.id, name: l.name }))
    : [];

  const labelsSection =
    safeLabels.length > 0
      ? `利用可能な既存ラベル一覧 (JSON):\n${JSON.stringify(safeLabels, null, 2)}`
      : '利用可能な既存ラベル: なし（labelId は必ず null にしてください）';

  const trimmedMailText = typeof mailText === 'string' ? mailText.trim() : '';
  const inputNotice = hasImages
    ? trimmedMailText
      ? '以下のメール本文および添付されたメールスクリーンショット画像の内容をすべて正確に読み取ってください。'
      : '添付されたメールスクリーンショット画像内の文字・差出人・宛先・日時・要件をすべて正確に読み取ってください。'
    : '以下のメール本文の内容を正確に読み取ってください。';

  const mailTextSection = trimmedMailText
    ? `【メール本文テキスト】\n${trimmedMailText}`
    : '【メール本文テキスト】\n（テキスト入力なし：添付画像から読み取ってください）';

  return `あなたは日本のビジネスパーソン向けタスク管理アシスタントです。
${inputNotice}

【現在日時】
本日: ${todayFormatted}（基準日: ${todayYmd}）

【ユーザー設定ラベル】
${labelsSection}

【タスク抽出ルール】
1. 受信者（ユーザー）が実行すべき具体的なアクションをタスクとして抽出してください。
   - 単一用件のメール（例: 日程調整の候補確認・返信依頼、資料確認依頼など）は 1件のタスク にまとめてください。
   - 1通のメール内に独立した複数の依頼・期限がある場合は、必要な件数分のタスクに分けてください。
2. 日程調整・日時候補提示メールの扱い（重要）:
   - 「日時候補をいただきました」「ご都合のよい日時をお知らせください」「ご確認のほどよろしくお願い申し上げます」のような日程調整メールでは、候補日時ごとにタスクを分割せず、必ず「1件の返信・調整タスク」に統合してください。
   - 例: title は「半田様との日程調整を確認して大橋様へ返信」のように「誰との何の件か」「何をするか」が一目で分かる表現にしてください。
   - memo には「差出人（会社名・担当者名）」「関係者」「提示された全候補日時」「補足条件（『以降であれば何時開始でも可』等）」「URLや要対応事項」を改行で見やすく整理してください。
3. 期日（dueDate）の決定ルール:
   - メール内に明確な回答期限・提出期限がある場合（例: 「12月18日までにご返信ください」「明日まで」「来週月曜まで」等）は、本日（${todayYmd}）を基準に YYYY-MM-DD へ解決してください。
   - 明確な締切記載がなく複数の日時候補が並んでいる場合は、「最も早い候補日の前日」を提案してください（ただしそれが ${todayYmd} より前になる場合は ${todayYmd} にしてください）。
   - 確定済みの会議・面接・予定日がある場合は、その予定日（YYYY-MM-DD）を設定してください。
   - 年の記載がない月日は、本日（${todayYmd}）より約7日以上過去の日付になる場合のみ翌年として扱ってください。
   - 日付に関する手がかりが一切ない場合は null にしてください。
4. ラベル（labelId）の選択ルール:
   - 上記「利用可能な既存ラベル一覧」の中から内容に明確に合致するものがあれば、その id をそのまま設定してください。迷う場合や該当がない場合は必ず null にしてください。
5. 出力形式:
   - 必ず以下のJSONオブジェクトのみを出力してください（説明文やマークダウン装飾は付けないでください）。

{
  "summary": "メールの1行要約（日本語・50文字以内目安）",
  "tasks": [
    {
      "title": "具体的で簡潔なタスクタイトル（15〜40文字目安）",
      "memo": "送信元・関係者・候補日時・URL・要点を改行で整理したメモ",
      "dueDate": "YYYY-MM-DD または null",
      "dueReason": "期日提案の理由（短い説明。dueDate が null なら空文字 \"\"）",
      "labelId": "該当するラベルID または null"
    }
  ]
}

${mailTextSection}`;
}

/**
 * Extract and parse a JSON payload from raw LLM text output.
 * Handles markdown fences and surrounding prose.
 * @param {string} rawText
 * @returns {any}
 */
export function extractJsonPayload(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('AIからの応答が空でした。');
  }

  let cleaned = rawText.trim();

  // Strip ```json ... ``` or ``` ... ``` fences if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  // 1. Direct parse attempt
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    // Continue to outermost JSON extraction
  }

  // 2. Scan for outermost balanced {...} or [...]
  const firstObj = cleaned.indexOf('{');
  const firstArr = cleaned.indexOf('[');
  let startIdx = -1;
  let openChar = '{';
  let closeChar = '}';

  if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
    startIdx = firstObj;
    openChar = '{';
    closeChar = '}';
  } else if (firstArr !== -1) {
    startIdx = firstArr;
    openChar = '[';
    closeChar = ']';
  }

  if (startIdx !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = startIdx; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === openChar) {
        depth++;
      } else if (ch === closeChar) {
        depth--;
        if (depth === 0) {
          const slice = cleaned.slice(startIdx, i + 1);
          try {
            return JSON.parse(slice);
          } catch (_) {
            break;
          }
        }
      }
    }
  }

  throw new Error('AIの応答から有効なJSONデータを読み取れませんでした。');
}

/**
 * Resolve a model-suggested labelId / labelName against user's labels.
 * @param {{ labelId?: unknown, labelName?: unknown }} candidate
 * @param {Array<{ id: string, name: string }>} labels
 * @returns {string | null}
 */
export function resolveLabelId(candidate, labels = []) {
  if (!candidate || !Array.isArray(labels) || labels.length === 0) {
    return null;
  }

  const rawId = typeof candidate.labelId === 'string' ? candidate.labelId.trim() : '';
  if (rawId) {
    const exactIdMatch = labels.find((l) => l && l.id === rawId);
    if (exactIdMatch) return exactIdMatch.id;
  }

  const candidateNames = [];
  if (typeof candidate.labelName === 'string' && candidate.labelName.trim()) {
    candidateNames.push(candidate.labelName.trim().toLowerCase());
  }
  if (rawId) {
    candidateNames.push(rawId.toLowerCase());
  }

  for (const nameLower of candidateNames) {
    const nameMatch = labels.find(
      (l) => l && typeof l.name === 'string' && l.name.trim().toLowerCase() === nameLower
    );
    if (nameMatch) return nameMatch.id;
  }

  return null;
}

/**
 * Create a blank editable draft item.
 * @param {Partial<{ id: string, checked: boolean, title: string, memo: string, dueDate: string, dueReason: string, labelId: string | null, destination: 'stock' | 'today' }>} [overrides]
 */
export function createDraftItem(overrides = {}) {
  const uniqueId =
    overrides.id ||
    `draft_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return {
    id: uniqueId,
    checked: overrides.checked !== undefined ? Boolean(overrides.checked) : true,
    title: typeof overrides.title === 'string' ? overrides.title : '',
    memo: typeof overrides.memo === 'string' ? overrides.memo : '',
    dueDate: typeof overrides.dueDate === 'string' ? overrides.dueDate : '',
    dueReason: typeof overrides.dueReason === 'string' ? overrides.dueReason : '',
    labelId: overrides.labelId || null,
    destination: overrides.destination === 'today' ? 'today' : 'stock'
  };
}

/**
 * Parse and normalize Gemini's raw JSON response into editable task drafts.
 * @param {string} rawText
 * @param {{ labels?: Array<{ id: string, name: string }> }} [options]
 * @returns {{ summary: string, tasks: Array<ReturnType<typeof createDraftItem>> }}
 */
export function parseMailTaskResponse(rawText, { labels = [] } = {}) {
  const parsed = extractJsonPayload(rawText);

  let summary = '';
  let rawTasks = [];

  if (Array.isArray(parsed)) {
    rawTasks = parsed;
  } else if (parsed && typeof parsed === 'object') {
    summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
    if (Array.isArray(parsed.tasks)) {
      rawTasks = parsed.tasks;
    } else if (typeof parsed.title === 'string') {
      // Graceful handling if model returns a single task object directly
      rawTasks = [parsed];
    }
  } else {
    throw new Error('AIの応答形式が不正です。');
  }

  const normalizedTasks = [];
  for (let i = 0; i < rawTasks.length && normalizedTasks.length < MAX_PARSED_TASKS; i++) {
    const item = rawTasks[i];
    if (!item || typeof item !== 'object') continue;

    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title) continue;

    const memo = typeof item.memo === 'string' ? item.memo.trim() : '';
    const rawDue = typeof item.dueDate === 'string' ? item.dueDate.trim() : '';
    const dueDate = isValidYMD(rawDue) ? rawDue : '';
    const dueReason =
      dueDate && typeof item.dueReason === 'string' ? item.dueReason.trim() : '';
    const labelId = resolveLabelId(item, labels);

    normalizedTasks.push(
      createDraftItem({
        id: `draft_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        checked: true,
        title,
        memo,
        dueDate,
        dueReason,
        labelId,
        destination: 'stock'
      })
    );
  }

  return {
    summary,
    tasks: normalizedTasks
  };
}
