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
  human_audit_enabled: boolean;
  human_audit_interval: number;
  human_audit_low_score_threshold: number;
  human_audit_max_per_session: number;
  human_audit_cooldown_minutes: number;
}

export interface Citation {
  label: string;
  chunk_id: string;
  file_name: string;
  source_path?: string | null;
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
  corpus_version?: number | null;
  index_version?: number | null;
  human_audit_prompt?: {
    show: boolean;
    reason: string;
    reviewed?: boolean;
    query_count?: number;
    interval?: number;
    low_score_threshold?: number;
    max_per_session?: number;
    cooldown_minutes?: number;
    llm_overall_score?: number | null;
  };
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
  corpus_version?: number | null;
  index_version?: number | null;
  human_audit_prompted?: number | null;
  human_audit_prompt_reason?: string | null;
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
  web_corpus_dir?: string;
  web_pages_count?: number;
  openai_key_configured: boolean;
  index_counts: Record<IndexStrategy, number>;
  corpus_version?: number;
  index_version?: number;
}

export interface DocumentItem {
  file_name: string;
  bytes: number;
  source_type?: 'pdf' | 'web';
  url?: string;
}

export interface WebCrawlResponse {
  ok: boolean;
  pages_saved: number;
  visited: number;
  skipped: Array<{ url: string; reason: string }>;
  output_path: string;
  allowed_domains: string[];
  seed_urls: string[];
  max_pages: number;
  max_depth: number;
  corpus_version: number;
}

export interface HumanAuditPayload {
  chat_log_id: number;
  groundedness_score: number;
  citation_score: number;
  relevance_score: number;
  completeness_score: number;
  clarity_score: number;
  overall_verdict: 'pass' | 'partial' | 'fail' | 'unable_to_judge';
  issue_tags: string[];
  comment?: string;
  reviewer_confidence: 'low' | 'medium' | 'high';
}

export interface AdminMetrics {
  total_chats: number;
  active_users: number;
  avg_retrieval_score?: number | null;
  refusals: number;
  human_audit_prompts: number;
  total_human_audits: number;
  avg_human_score?: number | null;
  avg_llm_score_snapshot?: number | null;
  human_verdicts: {
    pass: number;
    partial: number;
    fail: number;
    unable_to_judge: number;
  };
  citation_clicks: number;
}

export interface CitationClickPayload {
  chat_log_id?: number | null;
  citation_label?: string | null;
  chunk_id?: string | null;
  file_name: string;
  page_start?: number | null;
  page_end?: number | null;
  source_strategy?: string | null;
}
