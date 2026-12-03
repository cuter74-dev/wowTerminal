// 종량제 AI API 회사 구분 (#201) — 백엔드 설정 창의 'API 키 받기' 링크와 사용량 창(#200)의
// '사용량 페이지' 링크가 같이 쓴다. 주소의 호스트만 보고 정한다(사용자가 고친 경로는 상관없음).

export type ApiProvider = "openai" | "anthropic" | "gemini";

const HOSTS: Record<string, ApiProvider> = {
  "api.openai.com": "openai",
  "api.anthropic.com": "anthropic",
  "generativelanguage.googleapis.com": "gemini",
};

/** API 주소가 어느 회사 것인지. 로컬·자체 서버·모르는 곳이면 null. */
export function apiProviderOf(apiBase: string): ApiProvider | null {
  const m = /^\s*https?:\/\/([^/:?#\s]+)/i.exec(apiBase ?? "");
  if (!m) return null;
  return HOSTS[m[1].toLowerCase()] ?? null;
}

/** API 키를 만드는 곳. */
export const API_KEY_URL: Record<ApiProvider, string> = {
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://platform.claude.com/settings/keys",
  gemini: "https://aistudio.google.com/apikey",
};

/** 쓴 양·요금을 보는 곳(회사 콘솔). */
export const API_USAGE_URL: Record<ApiProvider, string> = {
  openai: "https://platform.openai.com/usage",
  anthropic: "https://platform.claude.com/usage",
  gemini: "https://aistudio.google.com/usage",
};

export const API_PROVIDER_NAME: Record<ApiProvider, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
};
