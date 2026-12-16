import {
  collection,
  doc,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  buildStandardVaultCsv,
  buildBrowserCompatCsv,
  buildVaultJsonBackup,
  formatExportFilename,
  parseVaultCsv
} from "./vault-csv-utils.js";

const BATCH_LIMIT = 400;
const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5MB

let dbInstance = null;
let getUserIdFn = () => null;
let getVaultsFn = () => [];
let getFilteredVaultsFn = () => [];
let getMasterPasswordFn = () => null;
let isVaultLockedFn = () => true;
let encryptPasswordFn = null;
let decryptPasswordFn = null;
let resetVaultActivityFn = () => {};

let isInitialized = false;
let isExporting = false;
let isImporting = false;

/** @type {Array<{ rowIndex: number, checked: boolean, title: string, category: string, url: string, loginId: string, password: string, memo: string, isDuplicate: boolean }>} */
let parsedImportItems = [];
let parsedTotalCount = 0;
let parsedDuplicateCount = 0;

// Cached DOM elements - triggers
let exportOpenBtn = null;
let csvImportOpenBtn = null;

// Cached DOM elements - Export modal
let exportBackdrop = null;
let exportCloseIconBtn = null;
let exportScopeAllRadio = null;
let exportScopeFilteredRadio = null;
let exportScopeAllLabel = null;
let exportScopeFilteredLabel = null;
let exportFormatCsvRadio = null;
let exportFormatBrowserRadio = null;
let exportFormatJsonRadio = null;
let exportMasterPwInput = null;
let exportTogglePwBtn = null;
let exportErrorEl = null;
let exportProgressEl = null;
let exportCancelBtn = null;
let exportSubmitBtn = null;

// Cached DOM elements - CSV Import modal
let importBackdrop = null;
let importCloseIconBtn = null;
let importDropzone = null;
let importFileInput = null;
let importFileBadge = null;
let importDefaultCategoryInput = null;
let importSkipDuplicatesCheckbox = null;
let importErrorEl = null;
let importPreviewSection = null;
let importSummaryEl = null;
let importPreviewListEl = null;
let importProgressEl = null;
let importCancelBtn = null;
let importSubmitBtn = null;

function cacheDomElements() {
  exportOpenBtn = document.getElementById("vault-export-btn");
  csvImportOpenBtn = document.getElementById("vault-csv-import-btn");

  exportBackdrop = document.getElementById("vault-export-modal-backdrop");
  exportCloseIconBtn = document.getElementById("vault-export-close-icon-btn");
  exportScopeAllRadio = document.getElementById("vault-export-scope-all");
  exportScopeFilteredRadio = document.getElementById("vault-export-scope-filtered");
  exportScopeAllLabel = document.getElementById("vault-export-scope-all-label");
  exportScopeFilteredLabel = document.getElementById("vault-export-scope-filtered-label");
  exportFormatCsvRadio = document.getElementById("vault-export-format-csv");
  exportFormatBrowserRadio = document.getElementById("vault-export-format-browser");
  exportFormatJsonRadio = document.getElementById("vault-export-format-json");
  exportMasterPwInput = document.getElementById("vault-export-master-pw");
  exportTogglePwBtn = document.getElementById("vault-export-toggle-pw");
  exportErrorEl = document.getElementById("vault-export-error");
  exportProgressEl = document.getElementById("vault-export-progress");
  exportCancelBtn = document.getElementById("vault-export-cancel-btn");
  exportSubmitBtn = document.getElementById("vault-export-submit-btn");

  importBackdrop = document.getElementById("vault-csv-import-modal-backdrop");
  importCloseIconBtn = document.getElementById("vault-csv-close-icon-btn");
  importDropzone = document.getElementById("vault-csv-dropzone");
  importFileInput = document.getElementById("vault-csv-file-input");
  importFileBadge = document.getElementById("vault-csv-file-badge");
  importDefaultCategoryInput = document.getElementById("vault-csv-default-category");
  importSkipDuplicatesCheckbox = document.getElementById("vault-csv-skip-duplicates");
  importErrorEl = document.getElementById("vault-csv-error");
  importPreviewSection = document.getElementById("vault-csv-preview-section");
  importSummaryEl = document.getElementById("vault-csv-summary");
  importPreviewListEl = document.getElementById("vault-csv-preview-list");
  importProgressEl = document.getElementById("vault-csv-progress");
  importCancelBtn = document.getElementById("vault-csv-cancel-btn");
  importSubmitBtn = document.getElementById("vault-csv-import-submit-btn");
}

function showMessageBox(title, text, icon = "info") {
  if (typeof Swal !== "undefined") {
    Swal.fire({ title, text, icon });
  } else {
    alert(`${title}\n${text}`);
  }
}

function showToast(title, icon = "success") {
  if (typeof Swal !== "undefined") {
    Swal.fire({
      toast: true,
      position: "top-end",
      icon,
      title,
      showConfirmButton: false,
      timer: 2400
    });
  }
}

function setExportError(msg) {
  if (!exportErrorEl) return;
  if (!msg) {
    exportErrorEl.textContent = "";
    exportErrorEl.classList.add("hidden");
  } else {
    exportErrorEl.textContent = msg;
    exportErrorEl.classList.remove("hidden");
  }
}

function setExportProgress(msg) {
  if (!exportProgressEl) return;
  if (!msg) {
    exportProgressEl.textContent = "";
    exportProgressEl.classList.add("hidden");
  } else {
    exportProgressEl.textContent = msg;
    exportProgressEl.classList.remove("hidden");
  }
}

function setExportBusy(busy) {
  isExporting = busy;
  if (exportSubmitBtn) {
    exportSubmitBtn.disabled = busy;
    exportSubmitBtn.textContent = busy ? "エクスポート中..." : "📥 エクスポートを実行";
  }
  if (exportCancelBtn) exportCancelBtn.disabled = busy;
  if (exportCloseIconBtn) exportCloseIconBtn.disabled = busy;
  if (exportMasterPwInput) exportMasterPwInput.disabled = busy;
}

function clearExportModalFields() {
  if (exportMasterPwInput) {
    exportMasterPwInput.value = "";
    exportMasterPwInput.type = "password";
  }
  if (exportTogglePwBtn) exportTogglePwBtn.textContent = "👁️";
  setExportError("");
  setExportProgress("");
}

function openExportModal() {
  if (!exportBackdrop) return;
  if (isVaultLockedFn() || !getMasterPasswordFn()) {
    showMessageBox("ロック中", "先にマスターパスワードで Vault を解除してください。", "warning");
    return;
  }

  const allVaults = Array.isArray(getVaultsFn()) ? getVaultsFn() : [];
  if (allVaults.length === 0) {
    showMessageBox("エクスポート対象なし", "保存されているパスワードがありません。", "info");
    return;
  }

  const filteredVaults = Array.isArray(getFilteredVaultsFn()) ? getFilteredVaultsFn() : [];

  if (exportScopeAllLabel) {
    exportScopeAllLabel.textContent = `すべて（${allVaults.length}件）`;
  }
  if (exportScopeFilteredLabel) {
    exportScopeFilteredLabel.textContent = `現在の絞り込み結果のみ（${filteredVaults.length}件）`;
  }
  if (exportScopeAllRadio) {
    exportScopeAllRadio.checked = true;
  }
  if (exportScopeFilteredRadio) {
    exportScopeFilteredRadio.disabled =
      filteredVaults.length === 0 || filteredVaults.length === allVaults.length;
  }
  if (exportFormatCsvRadio) {
    exportFormatCsvRadio.checked = true;
  }

  clearExportModalFields();
  exportBackdrop.classList.remove("hidden");
  document.body.classList.add("modal-open");
  resetVaultActivityFn();
  setTimeout(() => exportMasterPwInput?.focus(), 0);
}

function closeExportModal({ force = false } = {}) {
  if (!exportBackdrop) return;
  if (!force && isExporting) return;
  exportBackdrop.classList.add("hidden");
  clearExportModalFields();
  if (!importBackdrop || importBackdrop.classList.contains("hidden")) {
    document.body.classList.remove("modal-open");
  }
}

function triggerFileDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function handleExportSubmit() {
  if (isExporting) return;

  if (isVaultLockedFn()) {
    setExportError("Vault がロックされています。解除してからやり直してください。");
    return;
  }

  const currentMasterPw = getMasterPasswordFn();
  const enteredPw = exportMasterPwInput ? exportMasterPwInput.value : "";

  if (!enteredPw || enteredPw !== currentMasterPw) {
    setExportError("マスターパスワードが一致しません。");
    exportMasterPwInput?.focus();
    return;
  }

  const useFiltered = Boolean(exportScopeFilteredRadio?.checked);
  const sourceItems = useFiltered
    ? (Array.isArray(getFilteredVaultsFn()) ? getFilteredVaultsFn() : [])
    : (Array.isArray(getVaultsFn()) ? getVaultsFn() : []);

  if (sourceItems.length === 0) {
    setExportError("エクスポート対象の項目がありません。");
    return;
  }

  let format = "csv";
  if (exportFormatBrowserRadio?.checked) format = "browser-csv";
  else if (exportFormatJsonRadio?.checked) format = "json";

  setExportError("");
  setExportBusy(true);
  setExportProgress(`復号してファイルを作成中... (0 / ${sourceItems.length})`);

  const plainRecords = [];
  let decryptFailedCount = 0;

  try {
    for (let i = 0; i < sourceItems.length; i++) {
      const v = sourceItems[i];
      let plainPw = "";
      if (v?.password) {
        if (typeof v.password === "object" && v.password.encryptedData) {
          const decrypted = await decryptPasswordFn(v.password, currentMasterPw);
          if (decrypted === null) {
            decryptFailedCount++;
          } else {
            plainPw = decrypted;
          }
        } else if (typeof v.password === "string") {
          plainPw = v.password;
        }
      }

      plainRecords.push({
        title: v?.title || "",
        category: v?.category || "",
        url: v?.url || "",
        loginId: v?.loginId || "",
        password: plainPw,
        memo: v?.memo || ""
      });

      resetVaultActivityFn();
      setExportProgress(`復号してファイルを作成中... (${i + 1} / ${sourceItems.length})`);
    }

    let outputText = "";
    let mimeType = "text/csv;charset=utf-8";
    if (format === "browser-csv") {
      outputText = buildBrowserCompatCsv(plainRecords);
    } else if (format === "json") {
      outputText = buildVaultJsonBackup(plainRecords);
      mimeType = "application/json;charset=utf-8";
    } else {
      outputText = buildStandardVaultCsv(plainRecords);
    }

    const filename = formatExportFilename(format);
    triggerFileDownload(outputText, filename, mimeType);

    const exportedCount = plainRecords.length;
    closeExportModal({ force: true });

    if (decryptFailedCount > 0) {
      showMessageBox(
        "エクスポート完了（一部復号失敗）",
        `${exportedCount}件を書き出しましたが、${decryptFailedCount}件は復号に失敗したためパスワード欄が空になっています。`,
        "warning"
      );
    } else {
      showToast(`📤 ${exportedCount}件のパスワードをエクスポートしました！`);
    }
  } catch (err) {
    console.error("Vault export error:", err);
    setExportError(`エクスポートに失敗しました: ${err?.message || "不明なエラー"}`);
  } finally {
    // Wipe temporary plaintext password references
    plainRecords.forEach((rec) => {
      rec.password = "";
    });
    plainRecords.length = 0;
    setExportProgress("");
    setExportBusy(false);
  }
}

// ===== CSV Import Modal Logic =====

function setImportError(msg) {
  if (!importErrorEl) return;
  if (!msg) {
    importErrorEl.textContent = "";
    importErrorEl.classList.add("hidden");
  } else {
    importErrorEl.textContent = msg;
    importErrorEl.classList.remove("hidden");
  }
}

function setImportProgress(msg) {
  if (!importProgressEl) return;
  if (!msg) {
    importProgressEl.textContent = "";
    importProgressEl.classList.add("hidden");
  } else {
    importProgressEl.textContent = msg;
    importProgressEl.classList.remove("hidden");
  }
}

function setImportBusy(busy) {
  isImporting = busy;
  if (importCancelBtn) importCancelBtn.disabled = busy;
  if (importCloseIconBtn) importCloseIconBtn.disabled = busy;
  if (importDefaultCategoryInput) importDefaultCategoryInput.disabled = busy;
  if (importSkipDuplicatesCheckbox) importSkipDuplicatesCheckbox.disabled = busy;
  updateImportSummaryAndButton();
}

function clearImportData() {
  parsedImportItems.forEach((it) => {
    it.password = "";
  });
  parsedImportItems = [];
  parsedTotalCount = 0;
  parsedDuplicateCount = 0;
  if (importFileInput) importFileInput.value = "";
  if (importFileBadge) {
    importFileBadge.textContent = "";
    importFileBadge.classList.add("hidden");
  }
  if (importDefaultCategoryInput) importDefaultCategoryInput.value = "";
  if (importSkipDuplicatesCheckbox) importSkipDuplicatesCheckbox.checked = true;
  if (importPreviewListEl) importPreviewListEl.innerHTML = "";
  if (importPreviewSection) importPreviewSection.classList.add("hidden");
  setImportError("");
  setImportProgress("");
  updateImportSummaryAndButton();
}

function openCsvImportModal() {
  if (!importBackdrop) return;
  if (isVaultLockedFn() || !getMasterPasswordFn()) {
    showMessageBox("ロック中", "先にマスターパスワードで Vault を解除してください。", "warning");
    return;
  }
  clearImportData();
  importBackdrop.classList.remove("hidden");
  document.body.classList.add("modal-open");
  resetVaultActivityFn();
}

function closeCsvImportModal({ force = false } = {}) {
  if (!importBackdrop) return;
  if (!force && isImporting) return;
  importBackdrop.classList.add("hidden");
  clearImportData();
  if (!exportBackdrop || exportBackdrop.classList.contains("hidden")) {
    document.body.classList.remove("modal-open");
  }
}

function updateImportSummaryAndButton() {
  const selectedCount = parsedImportItems.filter((it) => it.checked).length;

  if (importSummaryEl) {
    if (parsedTotalCount > 0) {
      importSummaryEl.textContent = `全${parsedTotalCount}件（重複 ${parsedDuplicateCount}件 / インポート対象 ${selectedCount}件）`;
    } else {
      importSummaryEl.textContent = "";
    }
  }

  if (importSubmitBtn) {
    importSubmitBtn.textContent = isImporting
      ? "暗号化して保存中..."
      : `選択した項目をインポート（${selectedCount}件）`;
    importSubmitBtn.disabled = isImporting || selectedCount === 0;
  }
}

function renderImportPreviewList() {
  if (!importPreviewSection || !importPreviewListEl) return;

  if (parsedImportItems.length === 0) {
    importPreviewSection.classList.add("hidden");
    importPreviewListEl.innerHTML = "";
    updateImportSummaryAndButton();
    return;
  }

  importPreviewSection.classList.remove("hidden");
  importPreviewListEl.innerHTML = "";

  const defaultCategory = importDefaultCategoryInput
    ? importDefaultCategoryInput.value.trim()
    : "";

  parsedImportItems.forEach((item) => {
    const row = document.createElement("div");
    row.className = `vault-csv-preview-row${item.checked ? "" : " is-unchecked"}`;

    const checkWrap = document.createElement("label");
    checkWrap.className = "vault-csv-row-check";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = item.checked;
    cb.addEventListener("change", () => {
      item.checked = cb.checked;
      row.classList.toggle("is-unchecked", !item.checked);
      updateImportSummaryAndButton();
    });

    const body = document.createElement("div");
    body.className = "vault-csv-row-body";

    const topLine = document.createElement("div");
    topLine.className = "vault-csv-row-top";

    const titleSpan = document.createElement("span");
    titleSpan.className = "vault-csv-row-title";
    titleSpan.textContent = item.title;
    topLine.appendChild(titleSpan);

    const effectiveCategory = item.category || defaultCategory;
    if (effectiveCategory) {
      const catBadge = document.createElement("span");
      catBadge.className = "vault-csv-badge vault-csv-badge-cat";
      catBadge.textContent = effectiveCategory;
      topLine.appendChild(catBadge);
    }

    if (item.isDuplicate) {
      const dupBadge = document.createElement("span");
      dupBadge.className = "vault-csv-badge vault-csv-badge-dup";
      dupBadge.textContent = "重複";
      topLine.appendChild(dupBadge);
    }

    const metaLine = document.createElement("div");
    metaLine.className = "vault-csv-row-meta";

    const idSpan = document.createElement("span");
    idSpan.textContent = item.loginId ? `ID: ${item.loginId}` : "ID: 未設定";

    const pwBadge = document.createElement("span");
    pwBadge.className = `vault-csv-pw-status${item.password ? " has-pw" : ""}`;
    pwBadge.textContent = item.password ? "🔑 パスワードあり" : "パスワードなし";

    metaLine.append(idSpan, pwBadge);
    body.append(topLine, metaLine);

    checkWrap.append(cb, body);
    row.appendChild(checkWrap);
    importPreviewListEl.appendChild(row);
  });

  updateImportSummaryAndButton();
}

function readCsvFileText(file) {
  if (typeof file.text === "function") {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error || new Error("ファイルの読み込みに失敗しました。"));
    reader.readAsText(file, "UTF-8");
  });
}

async function handleCsvFileSelected(file) {
  if (!file || isImporting) return;

  setImportError("");
  const lowerName = (file.name || "").toLowerCase();
  const isCsvType =
    lowerName.endsWith(".csv") ||
    file.type === "text/csv" ||
    file.type === "application/vnd.ms-excel" ||
    file.type === "text/plain" ||
    file.type === "";

  if (!isCsvType) {
    setImportError("CSVファイル（.csv）を選択してください。");
    return;
  }
  if (file.size > MAX_CSV_BYTES) {
    setImportError("ファイルサイズが大きすぎます（5MB以下のCSVを選択してください）。");
    return;
  }

  try {
    const csvText = await readCsvFileText(file);
    const existingVaults = Array.isArray(getVaultsFn()) ? getVaultsFn() : [];
    const result = parseVaultCsv(csvText, existingVaults);

    const skipDuplicates = importSkipDuplicatesCheckbox
      ? importSkipDuplicatesCheckbox.checked
      : true;
    result.items.forEach((it) => {
      if (it.isDuplicate) {
        it.checked = !skipDuplicates;
      }
    });

    parsedImportItems = result.items;
    parsedTotalCount = result.totalCount;
    parsedDuplicateCount = result.duplicateCount;

    if (importFileBadge) {
      importFileBadge.textContent = `📄 ${file.name}（${result.totalCount}件を読み込みました）`;
      importFileBadge.classList.remove("hidden");
    }

    renderImportPreviewList();
    resetVaultActivityFn();
  } catch (err) {
    console.error("CSV parse error:", err);
    parsedImportItems = [];
    parsedTotalCount = 0;
    parsedDuplicateCount = 0;
    if (importFileBadge) importFileBadge.classList.add("hidden");
    renderImportPreviewList();
    setImportError(err?.message || "CSVの解析に失敗しました。");
  }
}

async function handleImportSubmit() {
  if (isImporting) return;

  if (isVaultLockedFn()) {
    setImportError("Vault がロックされています。解除してからやり直してください。");
    return;
  }

  const userId = typeof getUserIdFn === "function" ? getUserIdFn() : null;
  const masterPw = typeof getMasterPasswordFn === "function" ? getMasterPasswordFn() : null;
  if (!userId) {
    setImportError("ユーザー認証を確認できませんでした。再ログインしてください。");
    return;
  }
  if (!masterPw) {
    setImportError("マスターパスワードを確認できませんでした。再度ロック解除してください。");
    return;
  }

  const selected = parsedImportItems.filter((it) => it.checked);
  if (selected.length === 0) {
    setImportError("インポートする項目を1件以上選択してください。");
    return;
  }

  const defaultCategory = importDefaultCategoryInput
    ? importDefaultCategoryInput.value.trim()
    : "";

  setImportError("");
  setImportBusy(true);

  try {
    const preparedDocs = [];

    for (let i = 0; i < selected.length; i++) {
      const item = selected[i];
      setImportProgress(`暗号化して保存中... (${i + 1} / ${selected.length})`);

      let pwToSave = "";
      if (item.password) {
        pwToSave = await encryptPasswordFn(item.password, masterPw);
      }

      preparedDocs.push({
        userId,
        title: item.title || "(無題)",
        category: item.category || defaultCategory,
        url: item.url || "",
        loginId: item.loginId || "",
        password: pwToSave,
        memo: item.memo || "",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      resetVaultActivityFn();
    }

    setImportProgress(`Firestoreへ書き込み中... (${preparedDocs.length}件)`);

    for (let offset = 0; offset < preparedDocs.length; offset += BATCH_LIMIT) {
      const chunk = preparedDocs.slice(offset, offset + BATCH_LIMIT);
      const batch = writeBatch(dbInstance);
      chunk.forEach((docData) => {
        const ref = doc(collection(dbInstance, "vaults"));
        batch.set(ref, docData);
      });
      await batch.commit();
    }

    const importedCount = preparedDocs.length;
    closeCsvImportModal({ force: true });
    showToast(`📥 ${importedCount}件のパスワードをインポートしました！`);
  } catch (err) {
    console.error("Vault CSV import error:", err);
    setImportError(`インポートに失敗しました: ${err?.message || "時間をおいて再度お試しください。"}`);
  } finally {
    setImportProgress("");
    setImportBusy(false);
  }
}

function setupEventListeners() {
  if (exportOpenBtn) {
    exportOpenBtn.addEventListener("click", openExportModal);
  }
  if (csvImportOpenBtn) {
    csvImportOpenBtn.addEventListener("click", openCsvImportModal);
  }

  // Export modal listeners
  if (exportCloseIconBtn) {
    exportCloseIconBtn.addEventListener("click", () => closeExportModal());
  }
  if (exportCancelBtn) {
    exportCancelBtn.addEventListener("click", () => closeExportModal());
  }
  if (exportBackdrop) {
    exportBackdrop.addEventListener("click", (e) => {
      if (e.target === exportBackdrop) closeExportModal();
    });
  }
  if (exportTogglePwBtn && exportMasterPwInput) {
    exportTogglePwBtn.addEventListener("click", () => {
      const isPw = exportMasterPwInput.type === "password";
      exportMasterPwInput.type = isPw ? "text" : "password";
      exportTogglePwBtn.textContent = isPw ? "🙈" : "👁️";
    });
  }
  if (exportMasterPwInput) {
    exportMasterPwInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleExportSubmit();
      }
    });
  }
  if (exportSubmitBtn) {
    exportSubmitBtn.addEventListener("click", handleExportSubmit);
  }

  // CSV Import modal listeners
  if (importCloseIconBtn) {
    importCloseIconBtn.addEventListener("click", () => closeCsvImportModal());
  }
  if (importCancelBtn) {
    importCancelBtn.addEventListener("click", () => closeCsvImportModal());
  }
  if (importBackdrop) {
    importBackdrop.addEventListener("click", (e) => {
      if (e.target === importBackdrop) closeCsvImportModal();
    });
  }

  if (importDropzone && importFileInput) {
    importDropzone.addEventListener("click", () => {
      if (!isImporting) importFileInput.click();
    });
    importDropzone.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && !isImporting) {
        e.preventDefault();
        importFileInput.click();
      }
    });
    importDropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      importDropzone.classList.add("is-dragover");
    });
    importDropzone.addEventListener("dragleave", (e) => {
      if (!importDropzone.contains(e.relatedTarget)) {
        importDropzone.classList.remove("is-dragover");
      }
    });
    importDropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      importDropzone.classList.remove("is-dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file) handleCsvFileSelected(file);
    });
    importFileInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) handleCsvFileSelected(file);
      importFileInput.value = "";
    });
  }

  if (importSkipDuplicatesCheckbox) {
    importSkipDuplicatesCheckbox.addEventListener("change", () => {
      const skip = importSkipDuplicatesCheckbox.checked;
      parsedImportItems.forEach((it) => {
        if (it.isDuplicate) {
          it.checked = !skip;
        }
      });
      renderImportPreviewList();
    });
  }

  if (importDefaultCategoryInput) {
    importDefaultCategoryInput.addEventListener("input", () => {
      if (parsedImportItems.length > 0) {
        renderImportPreviewList();
      }
    });
  }

  if (importSubmitBtn) {
    importSubmitBtn.addEventListener("click", handleImportSubmit);
  }

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (exportBackdrop && !exportBackdrop.classList.contains("hidden")) {
      closeExportModal();
    } else if (importBackdrop && !importBackdrop.classList.contains("hidden")) {
      closeCsvImportModal();
    }
  });
}

/**
 * Initialize Vault Export & CSV Import UI and handlers.
 */
export function initializeVaultExportImport({
  db,
  getUserId,
  getVaults,
  getFilteredVaults,
  getMasterPassword,
  isVaultLocked,
  encryptPassword,
  decryptPassword,
  resetVaultActivity
}) {
  dbInstance = db;
  getUserIdFn = typeof getUserId === "function" ? getUserId : () => null;
  getVaultsFn = typeof getVaults === "function" ? getVaults : () => [];
  getFilteredVaultsFn = typeof getFilteredVaults === "function" ? getFilteredVaults : () => [];
  getMasterPasswordFn = typeof getMasterPassword === "function" ? getMasterPassword : () => null;
  isVaultLockedFn = typeof isVaultLocked === "function" ? isVaultLocked : () => true;
  encryptPasswordFn = encryptPassword;
  decryptPasswordFn = decryptPassword;
  resetVaultActivityFn = typeof resetVaultActivity === "function" ? resetVaultActivity : () => {};

  if (isInitialized) return;
  isInitialized = true;

  cacheDomElements();
  setupEventListeners();
}

/**
 * Clear decrypted/parsed plaintext data and close modals when Vault locks or user signs out.
 */
export function resetVaultExportImportState() {
  isExporting = false;
  isImporting = false;
  closeExportModal({ force: true });
  closeCsvImportModal({ force: true });
}
