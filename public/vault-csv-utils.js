const UTF8_BOM = "\uFEFF";

const HEADER_ALIASES = {
  title: [
    "サービス名",
    "タイトル",
    "title",
    "name",
    "service",
    "site",
    "site name",
    "account"
  ],
  category: [
    "カテゴリ",
    "カテゴリー",
    "category",
    "folder",
    "group",
    "grouping"
  ],
  url: [
    "url",
    "uri",
    "website",
    "login_uri",
    "アドレス",
    "リンク",
    "web address"
  ],
  loginId: [
    "ログインid",
    "ログインid / メール",
    "ログインid/メール",
    "id",
    "username",
    "user",
    "login",
    "login_username",
    "email",
    "メールアドレス",
    "ユーザー名",
    "アカウント"
  ],
  password: [
    "パスワード",
    "password",
    "pass",
    "login_password",
    "pw"
  ],
  memo: [
    "メモ",
    "備考",
    "note",
    "notes",
    "memo",
    "extra",
    "comment",
    "comments"
  ]
};

/**
 * RFC 4180 cell escaper. Never alters password characters.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeCsvCell(value) {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Encode rows as UTF-8 BOM CSV with CRLF line endings.
 * @param {string[]} headers
 * @param {Array<Array<unknown>>} rows
 * @returns {string}
 */
function encodeCsv(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(","));
  }
  return UTF8_BOM + lines.join("\r\n") + "\r\n";
}

/**
 * Build standard CoralDesk Vault CSV (UTF-8 BOM + Japanese headers).
 * @param {Array<{title?: string, category?: string, url?: string, loginId?: string, password?: string, memo?: string}>} records
 * @returns {string}
 */
export function buildStandardVaultCsv(records = []) {
  const headers = ["サービス名", "カテゴリ", "URL", "ログインID", "パスワード", "メモ"];
  const rows = records.map((r) => [
    r?.title ?? "",
    r?.category ?? "",
    r?.url ?? "",
    r?.loginId ?? "",
    r?.password ?? "",
    r?.memo ?? ""
  ]);
  return encodeCsv(headers, rows);
}

/**
 * Build browser-compatible CSV (Chrome / Edge / Safari / 1Password / Bitwarden).
 * Header: name,url,username,password,note
 * @param {Array<{title?: string, category?: string, url?: string, loginId?: string, password?: string, memo?: string}>} records
 * @returns {string}
 */
export function buildBrowserCompatCsv(records = []) {
  const headers = ["name", "url", "username", "password", "note"];
  const rows = records.map((r) => {
    const category = typeof r?.category === "string" ? r.category.trim() : "";
    const memo = typeof r?.memo === "string" ? r.memo : "";
    let note = memo;
    if (category && memo) {
      note = `[${category}] ${memo}`;
    } else if (category) {
      note = `[${category}]`;
    }
    return [
      r?.title ?? "",
      r?.url ?? "",
      r?.loginId ?? "",
      r?.password ?? "",
      note
    ];
  });
  return encodeCsv(headers, rows);
}

/**
 * Build formatted JSON backup payload for Vault records.
 * @param {Array<{title?: string, category?: string, url?: string, loginId?: string, password?: string, memo?: string}>} records
 * @param {Date} [exportedAt]
 * @returns {string}
 */
export function buildVaultJsonBackup(records = [], exportedAt = new Date()) {
  const dt =
    exportedAt instanceof Date && !Number.isNaN(exportedAt.getTime())
      ? exportedAt
      : new Date();
  const items = records.map((r) => ({
    title: r?.title ?? "",
    category: r?.category ?? "",
    url: r?.url ?? "",
    loginId: r?.loginId ?? "",
    password: r?.password ?? "",
    memo: r?.memo ?? ""
  }));
  return JSON.stringify(
    {
      app: "CoralDesk Vault",
      version: 1,
      exportedAt: dt.toISOString(),
      count: items.length,
      items
    },
    null,
    2
  );
}

/**
 * Build timestamped local filename for the selected export format.
 * @param {'csv' | 'browser-csv' | 'json'} format
 * @param {Date} [date]
 * @returns {string}
 */
export function formatExportFilename(format, date = new Date()) {
  const dt =
    date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  const stamp = `${y}${m}${d}-${hh}${mm}`;

  if (format === "browser-csv") {
    return `coraldesk-vault-browser-${stamp}.csv`;
  }
  if (format === "json") {
    return `coraldesk-vault-${stamp}.json`;
  }
  return `coraldesk-vault-${stamp}.csv`;
}

/**
 * Full RFC 4180 CSV parser supporting UTF-8 BOM, quotes, escaped quotes (""),
 * embedded commas, and multiline CR/LF/CRLF fields.
 * @param {string} text
 * @returns {string[][]}
 */
export function parseCsvText(text) {
  if (typeof text !== "string") return [];
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (!input.trim()) return [];

  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (cell.length === 0) {
        inQuotes = true;
      } else {
        cell += ch;
      }
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      if (input[i + 1] === "\n") {
        i++;
      }
      row.push(cell);
      if (row.some((c) => c.trim() !== "")) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      if (row.some((c) => c.trim() !== "")) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  // Final cell/row if file does not end with a newline
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim() !== "")) {
      rows.push(row);
    }
  }

  return rows;
}

/**
 * Derive a fallback service title from a URL (stripped of www.).
 * @param {string} url
 * @returns {string}
 */
export function deriveTitleFromUrl(url) {
  if (typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    const withProto = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.hostname) {
      return parsed.hostname.replace(/^www\./i, "");
    }
  } catch (_) {
    // Fallback to trimmed string below
  }
  return trimmed;
}

/**
 * Compute normalized duplicate-matching keys for a Vault record.
 * @param {{ title?: string, url?: string, loginId?: string }} record
 * @returns {string[]}
 */
export function normalizeVaultImportKey(record = {}) {
  const title = typeof record.title === "string" ? record.title.trim().toLowerCase() : "";
  const loginId = typeof record.loginId === "string" ? record.loginId.trim().toLowerCase() : "";
  const url = typeof record.url === "string" ? record.url.trim() : "";

  const keys = [];
  if (title) {
    keys.push(`t:${title}::u:${loginId}`);
  }
  if (url && loginId) {
    const host = deriveTitleFromUrl(url).toLowerCase();
    if (host) {
      keys.push(`h:${host}::u:${loginId}`);
    }
  }
  return keys;
}

/**
 * Parse a CSV string into Vault import preview items, auto-detecting headers from
 * CoralDesk Vault, Chrome/Edge, Apple Passwords/Safari, 1Password, and Bitwarden.
 * @param {string} csvText
 * @param {Array<{ title?: string, url?: string, loginId?: string }>} [existingVaults]
 */
export function parseVaultCsv(csvText, existingVaults = []) {
  const rows = parseCsvText(csvText);
  if (rows.length === 0) {
    throw new Error("CSVファイルが空です。");
  }

  const headerRow = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, " "));
  const columnMap = {
    title: -1,
    category: -1,
    url: -1,
    loginId: -1,
    password: -1,
    memo: -1
  };

  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = headerRow.findIndex((h) => aliases.includes(h));
    if (idx !== -1) {
      columnMap[field] = idx;
    }
  }

  const hasCoreColumn =
    columnMap.title !== -1 ||
    columnMap.url !== -1 ||
    columnMap.loginId !== -1 ||
    columnMap.password !== -1;

  if (!hasCoreColumn) {
    throw new Error(
      "認識できるCSVヘッダーが見つかりませんでした（サービス名 / name、URL / url、ログインID / username、パスワード / password などの列名が必要です）。"
    );
  }

  if (rows.length < 2) {
    throw new Error("CSVにインポート対象のデータ行がありません。");
  }

  const existingKeys = new Set();
  if (Array.isArray(existingVaults)) {
    for (const existing of existingVaults) {
      for (const k of normalizeVaultImportKey(existing)) {
        existingKeys.add(k);
      }
    }
  }

  const items = [];
  let duplicateCount = 0;

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const getCol = (idx) => (idx >= 0 && idx < row.length ? row[idx] : "");

    const rawTitle = getCol(columnMap.title).trim();
    const category = getCol(columnMap.category).trim();
    const url = getCol(columnMap.url).trim();
    const loginId = getCol(columnMap.loginId).trim();
    const password = getCol(columnMap.password); // preserve exact password string
    const memo = getCol(columnMap.memo).trim();

    if (!rawTitle && !url && !loginId && !password && !memo) {
      continue;
    }

    const title = rawTitle || deriveTitleFromUrl(url) || loginId || "(無題)";
    const candidateKeys = normalizeVaultImportKey({ title, url, loginId });
    const isDuplicate = candidateKeys.some((k) => existingKeys.has(k));
    if (isDuplicate) duplicateCount++;

    items.push({
      rowIndex: r,
      checked: !isDuplicate,
      title,
      category,
      url,
      loginId,
      password,
      memo,
      isDuplicate
    });
  }

  if (items.length === 0) {
    throw new Error("CSVにインポート可能な有効データ行が見つかりませんでした。");
  }

  const detectedColumns = Object.entries(columnMap)
    .filter(([, idx]) => idx !== -1)
    .map(([field]) => field);

  return {
    items,
    totalCount: items.length,
    duplicateCount,
    detectedColumns
  };
}
