import {
  collection,
  doc,
  writeBatch,
  Timestamp,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  getVertexAI,
  getGenerativeModel
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-vertexai-preview.js";
import {
  buildMailTaskPrompt,
  parseMailTaskResponse,
  createDraftItem
} from "./mail-task-utils.js";

const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15MB raw upload limit
const DIRECT_INLINE_BYTES = 2 * 1024 * 1024; // 2MB threshold before resize
const MAX_IMAGE_EDGE = 2000;
const FOCALIST_MAX = 6;

let appInstance = null;
let dbInstance = null;
let vertexAIInstance = null;
let getUserIdFn = () => null;
let getLabelsFn = () => [];
let getTodayCountFn = () => 0;

let isInitialized = false;
let isAnalyzing = false;
let isRegistering = false;

/** @type {Array<{ id: string, file: File, previewUrl: string, name: string }>} */
let attachedImages = [];
/** @type {Array<ReturnType<typeof createDraftItem>>} */
let drafts = [];
let currentSummary = "";

// Cached DOM elements
let openBtn = null;
let switchBtn = null;
let addTaskModalBackdrop = null;
let modalBackdrop = null;
let modalDialog = null;
let closeIconBtn = null;
let closeBtn = null;
let textInput = null;
let dropzone = null;
let imageInput = null;
let imagePreviewsEl = null;
let analyzeBtn = null;
let clearBtn = null;
let loadingEl = null;
let errorEl = null;
let previewSection = null;
let summaryBox = null;
let addDraftBtn = null;
let focalistInfoEl = null;
let draftListEl = null;
let registerBtn = null;

function cacheDomElements() {
  openBtn = document.getElementById("open-mail-task-modal-button");
  switchBtn = document.getElementById("switch-to-mail-task-button");
  addTaskModalBackdrop = document.getElementById("add-task-modal-backdrop");
  modalBackdrop = document.getElementById("mail-task-modal-backdrop");
  modalDialog = document.getElementById("mail-task-modal");
  closeIconBtn = document.getElementById("mail-task-close-icon-btn");
  closeBtn = document.getElementById("mail-task-close-btn");
  textInput = document.getElementById("mail-task-text-input");
  dropzone = document.getElementById("mail-task-dropzone");
  imageInput = document.getElementById("mail-task-image-input");
  imagePreviewsEl = document.getElementById("mail-task-image-previews");
  analyzeBtn = document.getElementById("mail-task-analyze-btn");
  clearBtn = document.getElementById("mail-task-clear-btn");
  loadingEl = document.getElementById("mail-task-loading");
  errorEl = document.getElementById("mail-task-error");
  previewSection = document.getElementById("mail-task-preview-section");
  summaryBox = document.getElementById("mail-task-summary-box");
  addDraftBtn = document.getElementById("mail-task-add-draft-btn");
  focalistInfoEl = document.getElementById("mail-task-focalist-info");
  draftListEl = document.getElementById("mail-task-draft-list");
  registerBtn = document.getElementById("mail-task-register-btn");
}

function getAvailableLabels() {
  const labels = typeof getLabelsFn === "function" ? getLabelsFn() : [];
  return Array.isArray(labels) ? labels : [];
}

function getCurrentTodayCount() {
  const count = typeof getTodayCountFn === "function" ? getTodayCountFn() : 0;
  return Number.isFinite(count) && count >= 0 ? count : 0;
}

function isModalOpen() {
  return Boolean(modalBackdrop && !modalBackdrop.classList.contains("hidden"));
}

function showError(message) {
  if (!errorEl) return;
  if (!message) {
    errorEl.textContent = "";
    errorEl.classList.add("hidden");
    return;
  }
  errorEl.textContent = message;
  errorEl.classList.remove("hidden");
}

function setLoadingState(loading) {
  isAnalyzing = loading;
  if (loadingEl) loadingEl.classList.toggle("hidden", !loading);
  if (analyzeBtn) {
    analyzeBtn.disabled = loading || isRegistering;
    analyzeBtn.textContent = loading ? "AIで解析中..." : "✨ AIでタスクを抽出";
  }
  if (clearBtn) clearBtn.disabled = loading || isRegistering;
  if (closeIconBtn) closeIconBtn.disabled = loading || isRegistering;
  if (closeBtn) closeBtn.disabled = loading || isRegistering;
  updateRegisterControls();
}

function setRegisteringState(registering) {
  isRegistering = registering;
  if (analyzeBtn) analyzeBtn.disabled = registering || isAnalyzing;
  if (clearBtn) clearBtn.disabled = registering || isAnalyzing;
  if (closeIconBtn) closeIconBtn.disabled = registering || isAnalyzing;
  if (closeBtn) closeBtn.disabled = registering || isAnalyzing;
  updateRegisterControls();
}

function openMailTaskModal() {
  if (!modalBackdrop) return;
  showError("");
  modalBackdrop.classList.remove("hidden");
  document.body.classList.add("modal-open");
  updateRegisterControls();
  setTimeout(() => {
    textInput?.focus();
  }, 0);
}

function closeMailTaskModal({ force = false } = {}) {
  if (!modalBackdrop) return;
  if (!force && (isAnalyzing || isRegistering)) return;
  modalBackdrop.classList.add("hidden");
  document.body.classList.remove("modal-open");
}

function revokeAllImageUrls() {
  attachedImages.forEach((img) => {
    if (img.previewUrl) {
      try {
        URL.revokeObjectURL(img.previewUrl);
      } catch (_) {}
    }
  });
  attachedImages = [];
}

function clearInputsAndDrafts() {
  if (textInput) textInput.value = "";
  if (imageInput) imageInput.value = "";
  revokeAllImageUrls();
  renderImagePreviews();
  drafts = [];
  currentSummary = "";
  showError("");
  renderDraftSection();
}

function renderImagePreviews() {
  if (!imagePreviewsEl) return;
  imagePreviewsEl.innerHTML = "";
  if (attachedImages.length === 0) {
    imagePreviewsEl.classList.add("hidden");
    return;
  }
  imagePreviewsEl.classList.remove("hidden");

  attachedImages.forEach((item) => {
    const chip = document.createElement("div");
    chip.className = "mail-task-image-chip";

    const thumb = document.createElement("img");
    thumb.src = item.previewUrl;
    thumb.alt = item.name || "メール画像";
    thumb.className = "mail-task-image-thumb";

    const caption = document.createElement("span");
    caption.className = "mail-task-image-name";
    caption.textContent = item.name || "スクリーンショット";

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "mail-task-image-remove";
    removeBtn.setAttribute("aria-label", "画像を削除");
    removeBtn.textContent = "×";
    removeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      removeAttachedImage(item.id);
    });

    chip.append(thumb, caption, removeBtn);
    imagePreviewsEl.appendChild(chip);
  });
}

function removeAttachedImage(id) {
  const idx = attachedImages.findIndex((item) => item.id === id);
  if (idx === -1) return;
  const [removed] = attachedImages.splice(idx, 1);
  if (removed?.previewUrl) {
    try {
      URL.revokeObjectURL(removed.previewUrl);
    } catch (_) {}
  }
  renderImagePreviews();
}

function addImageFiles(fileList) {
  if (!fileList || fileList.length === 0) return;
  showError("");
  const incoming = Array.from(fileList);

  for (const file of incoming) {
    if (!file.type || !file.type.startsWith("image/")) {
      showError("画像ファイル（PNG / JPG / WebP など）のみ添付できます。");
      continue;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      showError(`画像「${file.name || "image"}」のサイズが大きすぎます（15MB以下にしてください）。`);
      continue;
    }
    if (attachedImages.length >= MAX_IMAGES) {
      showError(`画像は最大${MAX_IMAGES}枚まで添付できます。`);
      break;
    }
    const id = `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const previewUrl = URL.createObjectURL(file);
    attachedImages.push({
      id,
      file,
      previewUrl,
      name: file.name || `screenshot_${attachedImages.length + 1}.png`
    });
  }
  renderImagePreviews();
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error("画像の読み込みに失敗しました。"));
    reader.readAsDataURL(file);
  });
}

function loadImageDimensions(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ img, width: img.naturalWidth, height: img.naturalHeight, url });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("画像データのデコードに失敗しました。"));
    };
    img.src = url;
  });
}

/**
 * Convert an image File into Gemini inlineData, resizing when oversized (>2MB or >2000px).
 * @param {File} file
 */
async function prepareImageForGemini(file) {
  const { img, width, height, url } = await loadImageDimensions(file);
  try {
    const needsResize =
      file.size > DIRECT_INLINE_BYTES ||
      width > MAX_IMAGE_EDGE ||
      height > MAX_IMAGE_EDGE;

    if (!needsResize) {
      const base64 = await readFileAsBase64(file);
      return {
        inlineData: {
          data: base64,
          mimeType: file.type || "image/png"
        }
      };
    }

    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      const base64 = await readFileAsBase64(file);
      return {
        inlineData: {
          data: base64,
          mimeType: file.type || "image/png"
        }
      };
    }

    // Fill white background before JPEG conversion so transparent screenshots don't darken
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
    const commaIdx = dataUrl.indexOf(",");
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    return {
      inlineData: {
        data: base64,
        mimeType: "image/jpeg"
      }
    };
  } finally {
    try {
      URL.revokeObjectURL(url);
    } catch (_) {}
  }
}

function isUnsupportedConfigError(err) {
  const msg = `${err?.message || ""} ${err?.code || ""}`.toLowerCase();
  return (
    msg.includes("responsemimetype") ||
    msg.includes("response_mime_type") ||
    msg.includes("invalid_argument") ||
    msg.includes("invalid argument") ||
    msg.includes("400")
  );
}

async function handleAnalyze() {
  if (isAnalyzing || isRegistering) return;

  const userId = typeof getUserIdFn === "function" ? getUserIdFn() : null;
  if (!userId) {
    showError("ログイン状態を確認できませんでした。再ログイン後にお試しください。");
    return;
  }

  const mailText = textInput ? textInput.value.trim() : "";
  if (!mailText && attachedImages.length === 0) {
    showError("メール本文を入力するか、スクリーンショット画像を添付してください。");
    textInput?.focus();
    return;
  }

  showError("");
  setLoadingState(true);

  try {
    if (!vertexAIInstance) {
      vertexAIInstance = getVertexAI(appInstance, { location: "global" });
    }

    const labels = getAvailableLabels();
    const prompt = buildMailTaskPrompt({
      mailText,
      labels,
      todayDate: new Date(),
      hasImages: attachedImages.length > 0
    });

    const imageParts = await Promise.all(
      attachedImages.map((item) => prepareImageForGemini(item.file))
    );
    const contentParts = [prompt, ...imageParts];

    let result;
    try {
      const model = getGenerativeModel(vertexAIInstance, {
        model: "gemini-3.5-flash-lite",
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json"
        }
      });
      result = await model.generateContent(contentParts);
    } catch (primaryErr) {
      if (!isUnsupportedConfigError(primaryErr)) {
        throw primaryErr;
      }
      const fallbackModel = getGenerativeModel(vertexAIInstance, {
        model: "gemini-3.5-flash-lite",
        generationConfig: {
          temperature: 0.2
        }
      });
      result = await fallbackModel.generateContent(contentParts);
    }

    const rawText = result?.response?.text?.() || "";
    const parsed = parseMailTaskResponse(rawText, { labels });

    if (!parsed.tasks || parsed.tasks.length === 0) {
      drafts = [];
      currentSummary = parsed.summary || "";
      renderDraftSection();
      showError(
        "タスクを抽出できませんでした。メール本文が途切れていないか、画像が鮮明かをご確認のうえ再度お試しください。"
      );
      return;
    }

    currentSummary = parsed.summary;
    drafts = parsed.tasks;
    renderDraftSection();

    previewSection?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (err) {
    console.error("メール解析エラー:", err);
    showError(`AI解析に失敗しました: ${err?.message || "時間をおいて再度お試しください。"}`);
  } finally {
    setLoadingState(false);
  }
}

function updateRegisterControls() {
  const checkedDrafts = drafts.filter((d) => d.checked);
  const selectedCount = checkedDrafts.length;
  const selectedTodayCount = checkedDrafts.filter((d) => d.destination === "today").length;
  const currentToday = getCurrentTodayCount();
  const projectedToday = currentToday + selectedTodayCount;
  const overLimit = selectedTodayCount > 0 && projectedToday > FOCALIST_MAX;

  if (focalistInfoEl) {
    if (selectedTodayCount > 0) {
      focalistInfoEl.classList.remove("hidden");
      if (overLimit) {
        focalistInfoEl.classList.add("is-error");
        focalistInfoEl.textContent = `⚠️ Focalist（今日）は最大${FOCALIST_MAX}件までです（現在 ${currentToday}件 + 選択 ${selectedTodayCount}件 = ${projectedToday}件）。一部を「タスクストック」に変更してください。`;
      } else {
        focalistInfoEl.classList.remove("is-error");
        focalistInfoEl.textContent = `📌 Focalist（今日）枠: 現在 ${currentToday}/${FOCALIST_MAX} → 登録後 ${projectedToday}/${FOCALIST_MAX}`;
      }
    } else {
      focalistInfoEl.classList.add("hidden");
      focalistInfoEl.classList.remove("is-error");
      focalistInfoEl.textContent = "";
    }
  }

  if (registerBtn) {
    registerBtn.textContent = isRegistering
      ? "登録中..."
      : `選択したタスクを登録（${selectedCount}件）`;
    registerBtn.disabled =
      isAnalyzing || isRegistering || selectedCount === 0 || overLimit;
  }
}

function populateLabelSelect(selectEl, selectedLabelId) {
  const labels = getAvailableLabels();
  selectEl.innerHTML = "";

  const noneOpt = document.createElement("option");
  noneOpt.value = "";
  noneOpt.textContent = "ラベルなし";
  selectEl.appendChild(noneOpt);

  let matched = false;
  labels.forEach((lbl) => {
    const opt = document.createElement("option");
    opt.value = lbl.id;
    opt.textContent = lbl.name;
    if (lbl.id === selectedLabelId) {
      opt.selected = true;
      matched = true;
    }
    selectEl.appendChild(opt);
  });

  if (!matched) {
    noneOpt.selected = true;
  }
}

function renderDraftSection() {
  if (!previewSection || !draftListEl) return;

  if (drafts.length === 0) {
    previewSection.classList.add("hidden");
    draftListEl.innerHTML = "";
    if (summaryBox) {
      summaryBox.textContent = "";
      summaryBox.classList.add("hidden");
    }
    updateRegisterControls();
    return;
  }

  previewSection.classList.remove("hidden");

  if (summaryBox) {
    if (currentSummary) {
      summaryBox.textContent = `📝 メール要約: ${currentSummary}`;
      summaryBox.classList.remove("hidden");
    } else {
      summaryBox.textContent = "";
      summaryBox.classList.add("hidden");
    }
  }

  draftListEl.innerHTML = "";

  drafts.forEach((draft, idx) => {
    const card = document.createElement("div");
    card.className = `mail-task-draft-card${draft.checked ? "" : " is-unchecked"}`;
    card.dataset.draftId = draft.id;

    // Header row
    const headerRow = document.createElement("div");
    headerRow.className = "mail-task-draft-header";

    const checkLabel = document.createElement("label");
    checkLabel.className = "mail-task-draft-check-label";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = draft.checked;
    checkbox.addEventListener("change", () => {
      draft.checked = checkbox.checked;
      card.classList.toggle("is-unchecked", !draft.checked);
      updateRegisterControls();
    });

    const badge = document.createElement("span");
    badge.className = "mail-task-draft-index";
    badge.textContent = `タスク候補 ${idx + 1}`;
    checkLabel.append(checkbox, badge);

    const removeDraftBtn = document.createElement("button");
    removeDraftBtn.type = "button";
    removeDraftBtn.className = "mail-task-draft-remove-btn";
    removeDraftBtn.title = "この候補を削除";
    removeDraftBtn.textContent = "✕";
    removeDraftBtn.addEventListener("click", () => {
      drafts = drafts.filter((d) => d.id !== draft.id);
      renderDraftSection();
    });

    headerRow.append(checkLabel, removeDraftBtn);

    // Title field
    const titleField = document.createElement("div");
    titleField.className = "mail-task-field";
    const titleLabel = document.createElement("label");
    titleLabel.className = "mail-task-field-label";
    titleLabel.textContent = "タイトル";
    const titleInputEl = document.createElement("input");
    titleInputEl.type = "text";
    titleInputEl.className = "mail-task-draft-title";
    titleInputEl.placeholder = "タスクのタイトルを入力...";
    titleInputEl.value = draft.title;
    titleInputEl.addEventListener("input", () => {
      draft.title = titleInputEl.value;
      if (draft.title.trim()) {
        titleInputEl.classList.remove("has-error");
      }
    });
    titleField.append(titleLabel, titleInputEl);

    // Memo field
    const memoField = document.createElement("div");
    memoField.className = "mail-task-field";
    const memoLabel = document.createElement("label");
    memoLabel.className = "mail-task-field-label";
    memoLabel.textContent = "メモ（詳細・候補日時など）";
    const memoTextareaEl = document.createElement("textarea");
    memoTextareaEl.className = "mail-task-draft-memo";
    memoTextareaEl.rows = 3;
    memoTextareaEl.placeholder = "メール内容や候補日時...";
    memoTextareaEl.value = draft.memo;
    memoTextareaEl.addEventListener("input", () => {
      draft.memo = memoTextareaEl.value;
    });
    memoField.append(memoLabel, memoTextareaEl);

    // Meta grid: Due Date, Label, Destination
    const metaGrid = document.createElement("div");
    metaGrid.className = "mail-task-draft-meta-grid";

    // Due date
    const dueField = document.createElement("div");
    dueField.className = "mail-task-field";
    const dueLabel = document.createElement("label");
    dueLabel.className = "mail-task-field-label";
    dueLabel.textContent = "期日";
    const dueInputEl = document.createElement("input");
    dueInputEl.type = "date";
    dueInputEl.className = "mail-task-draft-due";
    dueInputEl.value = draft.dueDate;
    dueInputEl.addEventListener("change", () => {
      draft.dueDate = dueInputEl.value || "";
    });
    dueField.append(dueLabel, dueInputEl);
    if (draft.dueReason) {
      const reasonEl = document.createElement("div");
      reasonEl.className = "mail-task-due-reason";
      reasonEl.textContent = `💡 ${draft.dueReason}`;
      dueField.appendChild(reasonEl);
    }

    // Label
    const labelField = document.createElement("div");
    labelField.className = "mail-task-field";
    const labelHeading = document.createElement("label");
    labelHeading.className = "mail-task-field-label";
    labelHeading.textContent = "ラベル";
    const labelSelectEl = document.createElement("select");
    labelSelectEl.className = "mail-task-draft-label-select";
    populateLabelSelect(labelSelectEl, draft.labelId);
    labelSelectEl.addEventListener("change", () => {
      draft.labelId = labelSelectEl.value || null;
    });
    labelField.append(labelHeading, labelSelectEl);

    // Destination segmented control
    const destField = document.createElement("div");
    destField.className = "mail-task-field mail-task-dest-field";
    const destLabel = document.createElement("label");
    destLabel.className = "mail-task-field-label";
    destLabel.textContent = "登録先";
    const destGroup = document.createElement("div");
    destGroup.className = "mail-task-dest-toggle";

    const stockBtn = document.createElement("button");
    stockBtn.type = "button";
    stockBtn.className = `mail-task-dest-btn${draft.destination === "stock" ? " active" : ""}`;
    stockBtn.textContent = "タスクストック";

    const todayBtn = document.createElement("button");
    todayBtn.type = "button";
    todayBtn.className = `mail-task-dest-btn${draft.destination === "today" ? " active" : ""}`;
    todayBtn.textContent = "Focalist（今日）";

    stockBtn.addEventListener("click", () => {
      draft.destination = "stock";
      stockBtn.classList.add("active");
      todayBtn.classList.remove("active");
      updateRegisterControls();
    });

    todayBtn.addEventListener("click", () => {
      draft.destination = "today";
      todayBtn.classList.add("active");
      stockBtn.classList.remove("active");
      updateRegisterControls();
    });

    destGroup.append(stockBtn, todayBtn);
    destField.append(destLabel, destGroup);

    metaGrid.append(dueField, labelField, destField);

    card.append(headerRow, titleField, memoField, metaGrid);
    draftListEl.appendChild(card);
  });

  updateRegisterControls();
}

async function handleRegister() {
  if (isAnalyzing || isRegistering) return;

  const userId = typeof getUserIdFn === "function" ? getUserIdFn() : null;
  if (!userId) {
    showError("ログイン状態を確認できませんでした。再ログイン後にお試しください。");
    return;
  }

  const selectedDrafts = drafts.filter((d) => d.checked);
  if (selectedDrafts.length === 0) {
    showError("登録するタスクにチェックを入れてください。");
    return;
  }

  // Validate non-empty titles
  let firstInvalidTitleEl = null;
  selectedDrafts.forEach((d) => {
    if (!d.title.trim()) {
      const card = draftListEl?.querySelector(`[data-draft-id="${d.id}"]`);
      const inputEl = card?.querySelector(".mail-task-draft-title");
      if (inputEl) {
        inputEl.classList.add("has-error");
        if (!firstInvalidTitleEl) firstInvalidTitleEl = inputEl;
      }
    }
  });

  if (firstInvalidTitleEl) {
    showError("タイトルが空のタスク候補があります。入力するかチェックを外してください。");
    firstInvalidTitleEl.focus();
    return;
  }

  const currentTodayCount = getCurrentTodayCount();
  const selectedTodayCount = selectedDrafts.filter((d) => d.destination === "today").length;
  if (selectedTodayCount > 0 && currentTodayCount + selectedTodayCount > FOCALIST_MAX) {
    showError(
      `Focalist（今日）は最大${FOCALIST_MAX}件までです。現在${currentTodayCount}件あるため、残り${Math.max(0, FOCALIST_MAX - currentTodayCount)}件まで追加できます。`
    );
    updateRegisterControls();
    return;
  }

  showError("");
  setRegisteringState(true);

  try {
    const batch = writeBatch(dbInstance);
    const baseNow = Date.now();
    let todayIdx = 0;
    let stockIdx = 0;

    selectedDrafts.forEach((draft) => {
      const taskRef = doc(collection(dbInstance, "tasks"));
      const isToday = draft.destination === "today";
      batch.set(taskRef, {
        userId,
        title: draft.title.trim(),
        memo: draft.memo.trim(),
        status: isToday ? "today" : "stock",
        priority: isToday ? currentTodayCount + todayIdx++ : baseNow + stockIdx++,
        createdAt: serverTimestamp(),
        labelId: draft.labelId || null,
        dueDate: draft.dueDate ? Timestamp.fromDate(new Date(draft.dueDate)) : null
      });
    });

    await batch.commit();

    const registeredCount = selectedDrafts.length;
    clearInputsAndDrafts();
    closeMailTaskModal({ force: true });

    if (typeof Swal !== "undefined") {
      Swal.fire({
        toast: true,
        position: "top-end",
        icon: "success",
        title: `${registeredCount}件のタスクを登録しました！`,
        showConfirmButton: false,
        timer: 2200
      });
    }
  } catch (err) {
    console.error("タスク登録エラー:", err);
    showError(`タスクの登録に失敗しました: ${err?.message || "時間をおいて再度お試しください。"}`);
  } finally {
    setRegisteringState(false);
  }
}

function handleDocumentPaste(e) {
  if (!isModalOpen() || isAnalyzing || isRegistering) return;

  const clipboardData = e.clipboardData;
  if (!clipboardData) return;

  const imageFiles = [];
  if (clipboardData.items) {
    for (const item of clipboardData.items) {
      if (item.kind === "file" && item.type && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
  }
  if (imageFiles.length === 0 && clipboardData.files) {
    for (const file of clipboardData.files) {
      if (file.type && file.type.startsWith("image/")) {
        imageFiles.push(file);
      }
    }
  }

  if (imageFiles.length > 0) {
    e.preventDefault();
    addImageFiles(imageFiles);
  }
}

function setupEventListeners() {
  if (openBtn) {
    openBtn.addEventListener("click", openMailTaskModal);
  }

  if (switchBtn) {
    switchBtn.addEventListener("click", () => {
      if (addTaskModalBackdrop) addTaskModalBackdrop.classList.add("hidden");
      openMailTaskModal();
    });
  }

  if (closeIconBtn) {
    closeIconBtn.addEventListener("click", () => closeMailTaskModal());
  }

  if (closeBtn) {
    closeBtn.addEventListener("click", () => closeMailTaskModal());
  }

  if (modalBackdrop) {
    modalBackdrop.addEventListener("click", (e) => {
      if (e.target === modalBackdrop) {
        closeMailTaskModal();
      }
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isModalOpen()) {
      closeMailTaskModal();
    }
  });

  document.addEventListener("paste", handleDocumentPaste);

  if (dropzone && imageInput) {
    dropzone.addEventListener("click", () => {
      if (!isAnalyzing && !isRegistering) {
        imageInput.click();
      }
    });

    dropzone.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && !isAnalyzing && !isRegistering) {
        e.preventDefault();
        imageInput.click();
      }
    });

    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("is-dragover");
    });

    dropzone.addEventListener("dragleave", (e) => {
      if (!dropzone.contains(e.relatedTarget)) {
        dropzone.classList.remove("is-dragover");
      }
    });

    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("is-dragover");
      if (!isAnalyzing && !isRegistering && e.dataTransfer?.files) {
        addImageFiles(e.dataTransfer.files);
      }
    });

    imageInput.addEventListener("change", (e) => {
      if (e.target.files) {
        addImageFiles(e.target.files);
      }
      imageInput.value = "";
    });
  }

  if (analyzeBtn) {
    analyzeBtn.addEventListener("click", handleAnalyze);
  }

  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      if (isAnalyzing || isRegistering) return;
      clearInputsAndDrafts();
      textInput?.focus();
    });
  }

  if (addDraftBtn) {
    addDraftBtn.addEventListener("click", () => {
      if (isAnalyzing || isRegistering) return;
      drafts.push(createDraftItem({ checked: true, destination: "stock" }));
      renderDraftSection();
    });
  }

  if (registerBtn) {
    registerBtn.addEventListener("click", handleRegister);
  }
}

/**
 * Initialize the Email-to-Task module.
 * @param {object} config
 * @param {import("firebase/app").FirebaseApp} config.app
 * @param {import("firebase/firestore").Firestore} config.db
 * @param {() => string | null} config.getUserId
 * @param {() => Array<{id: string, name: string, color?: string}>} config.getLabels
 * @param {() => number} config.getTodayCount
 */
export function initializeMailTask({ app, db, getUserId, getLabels, getTodayCount }) {
  appInstance = app;
  dbInstance = db;
  getUserIdFn = typeof getUserId === "function" ? getUserId : () => null;
  getLabelsFn = typeof getLabels === "function" ? getLabels : () => [];
  getTodayCountFn = typeof getTodayCount === "function" ? getTodayCount : () => 0;

  if (isInitialized) return;
  isInitialized = true;

  cacheDomElements();
  setupEventListeners();
}

/**
 * Refresh label options on any currently rendered preview drafts when Firestore labels update.
 * @param {Array<{id: string, name: string}>} newLabels
 */
export function updateMailTaskLabels(newLabels) {
  const safeLabels = Array.isArray(newLabels) ? newLabels : [];
  if (!draftListEl || drafts.length === 0) return;

  drafts.forEach((draft) => {
    if (draft.labelId && !safeLabels.some((l) => l.id === draft.labelId)) {
      draft.labelId = null;
    }
    const card = draftListEl.querySelector(`[data-draft-id="${draft.id}"]`);
    const selectEl = card?.querySelector(".mail-task-draft-label-select");
    if (selectEl) {
      populateLabelSelect(selectEl, draft.labelId);
    }
  });
}

/**
 * Reset modal and transient input/draft state (e.g. on user sign-out).
 */
export function resetMailTaskState() {
  isAnalyzing = false;
  isRegistering = false;
  closeMailTaskModal({ force: true });
  clearInputsAndDrafts();
}
