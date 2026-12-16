import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js";
import {
  getAI,
  getGenerativeModel,
  AgentPlatformBackend
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-ai.js";
import { firebaseConfig } from "./firebase-config.js";

const AI_APP_NAME = "ai-app";
const APP_CHECK_SITE_KEY = "6Lc48kguAAAAADIwitx-l39fC2FoxmfzktDfweHQ";
export const DEFAULT_AI_MODEL = "gemini-3.5-flash-lite";

if (
  typeof location !== "undefined" &&
  ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
) {
  self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
}

const aiApp = initializeApp(firebaseConfig, AI_APP_NAME);

initializeAppCheck(aiApp, {
  provider: new ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY),
  isTokenAutoRefreshEnabled: true
});

const ai = getAI(aiApp, {
  backend: new AgentPlatformBackend()
});

/**
 * Return a GenerativeModel bound to the isolated Firebase AI Logic app ("ai-app").
 * Uses AgentPlatformBackend (defaults to location: "global") and gemini-3.5-flash-lite.
 * @param {object} [options]
 * @param {string} [options.model]
 * @param {string | object} [options.systemInstruction]
 * @param {object} [options.generationConfig]
 */
export function getAiModel({
  model = DEFAULT_AI_MODEL,
  systemInstruction,
  generationConfig
} = {}) {
  const modelParams = { model };
  if (systemInstruction != null) {
    modelParams.systemInstruction = systemInstruction;
  }
  if (generationConfig != null) {
    modelParams.generationConfig = generationConfig;
  }
  return getGenerativeModel(ai, modelParams);
}
