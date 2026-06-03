import type { ChatResponse, DocumentItem, StatusResponse, Strategy, User } from './types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const TOKEN_KEY = 'kraken_rag_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.detail ?? `Request failed: ${response.status}`);
  }
  return body as T;
}

export async function login(email: string, password: string): Promise<{ access_token: string; user: User }> {
  return request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export async function me(): Promise<User> {
  return request('/api/auth/me');
}

export async function getStatus(): Promise<StatusResponse> {
  return request('/api/documents/status');
}

export async function getDocuments(): Promise<{ documents: DocumentItem[]; pdf_dir: string }> {
  return request('/api/documents');
}

export async function ingest(force = false): Promise<{ counts: Record<Strategy, number>; message: string }> {
  return request('/api/ingest', {
    method: 'POST',
    body: JSON.stringify({ force, strategies: ['fixed_size', 'structure_aware'] }),
  });
}

export async function askQuestion(
  question: string,
  chunking_strategy: Strategy,
  top_k: number,
  run_judge: boolean,
): Promise<ChatResponse> {
  return request('/api/chat/query', {
    method: 'POST',
    body: JSON.stringify({ question, chunking_strategy, top_k, run_judge }),
  });
}

export async function sendFeedback(chat_log_id: number, rating: number, comment?: string, feedback_type?: string) {
  return request('/api/chat/feedback', {
    method: 'POST',
    body: JSON.stringify({ chat_log_id, rating, comment, feedback_type }),
  });
}

export function getDocumentUrl(fileName: string, pageStart?: number) {
  const pageHash = pageStart ? `#page=${pageStart}` : '';
  return `${API_BASE}/api/documents/file/${encodeURIComponent(fileName)}${pageHash}`;
}
