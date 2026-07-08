export type IndexStrategy = 'fixed_size' | 'structure_aware';
export type Strategy = IndexStrategy | 'hybrid';

export interface User {
  id: number;
  email: string;
  full_name?: string;
  role: 'admin' | 'user';
}

export interface RetrievalSettings {
  chunking_strategy: Strategy;
  top_k: number;
  run_judge: boolean;
  metadata_rerank_enabled: boolean;
}

export interface Citation {
  label: string;
  chunk_id: string;
  file_name: string;
  document: string;
  section_title: string;
  page_start: number;
  page_end: number;
  score: number;
  vector_score?: number | null;
  metadata_boost?: number | null;
  source_strategy?: IndexStrategy | null;
}

export interface Evidence extends Citation {
  text: string;
}

export interface ChatResponse {
  chat_log_id: number;
  session_id: number;
  question: string;
  answer: string;
  chunking_strategy: Strategy;
  citations: Citation[];
  evidence: Evidence[];
  judge?: Record<string, unknown> | null;
  retrieval_score: number;
  refused: boolean;
  top_k?: number;
  run_judge?: boolean;
  metadata_rerank_enabled?: boolean;
  retrieved_count?: number;
  latency_ms?: {
    embedding?: number | null;
    vector_query?: number | null;
    generation?: number | null;
    judge?: number | null;
    total?: number | null;
  };
  models?: {
    embedding?: string | null;
    generation?: string | null;
    judge?: string | null;
  };
}

export interface ChatHistoryItem {
  id: number;
  session_id: number;
  question: string;
  answer: string;
  chunking_strategy: Strategy;
  citations: Citation[];
  evidence?: Evidence[];
  judge?: Record<string, unknown> | null;
  retrieval_score: number;
  refused: boolean;
  top_k?: number;
  run_judge?: boolean;
  retrieved_count?: number;
  embedding_model?: string | null;
  generation_model?: string | null;
  judge_model?: string | null;
  embedding_latency_ms?: number | null;
  vector_query_latency_ms?: number | null;
  generation_latency_ms?: number | null;
  judge_latency_ms?: number | null;
  total_latency_ms?: number | null;
  created_at: string;
}

export interface ChatHistorySession {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
  latest_question?: string | null;
}

export interface StatusResponse {
  pdf_dir: string;
  pdf_dir_exists: boolean;
  openai_key_configured: boolean;
  index_counts: Record<IndexStrategy, number>;
}

export interface DocumentItem {
  file_name: string;
  bytes: number;
}
