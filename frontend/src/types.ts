export type Strategy = 'fixed_size' | 'structure_aware';

export interface User {
  id: number;
  email: string;
  full_name?: string;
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
}

export interface Evidence extends Citation {
  text: string;
}

export interface ChatResponse {
  chat_log_id: number;
  question: string;
  answer: string;
  chunking_strategy: Strategy;
  citations: Citation[];
  evidence: Evidence[];
  judge?: Record<string, unknown> | null;
  retrieval_score: number;
  refused: boolean;
}

export interface StatusResponse {
  pdf_dir: string;
  pdf_dir_exists: boolean;
  openai_key_configured: boolean;
  index_counts: Record<Strategy, number>;
}

export interface DocumentItem {
  file_name: string;
  bytes: number;
}
