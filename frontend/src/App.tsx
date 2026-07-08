import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Database,
  Download,
  FileText,
  LayoutDashboard,
  Loader2,
  LogOut,
  MoreVertical,
  MessageSquareText,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import {
  askQuestion,
  clearChatHistory,
  clearToken,
  deleteChatHistoryItem,
  getDocuments,
  getChatHistory,
  getChatSession,
  getRetrievalSettings,
  getStatus,
  getToken,
  getDocumentUrl,
  ingest,
  login,
  me,
  sendFeedback,
  setToken,
  updateRetrievalSettings,
  uploadDocuments,
} from './api';
import type {
  ChatHistoryItem,
  ChatHistorySession,
  ChatResponse,
  DocumentItem,
  RetrievalSettings,
  StatusResponse,
  Strategy,
  User,
} from './types';

interface ConversationItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  response?: ChatResponse;
}

const SUGGESTED_QUESTIONS = [
  'What risks are described in the MiCAR risk disclosure?',
  'How does Kraken safeguard client crypto-assets?',
  'What does the privacy notice say about how my personal data is used?',
];

function scorePercent(score?: number) {
  if (score === undefined) return 'N/A';
  return `${Math.round(Math.max(0, Math.min(1, score)) * 100)}%`;
}

function boostLabel(score?: number | null) {
  if (score === undefined || score === null) return 'N/A';
  return `+${Math.round(Math.max(0, score) * 100)} pts`;
}

function answerQualityScore(response?: ChatResponse) {
  const raw = response?.judge?.overall_score;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string') {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function answerQualityLevel(score?: number) {
  if (score === undefined) return 'unknown';
  if (score >= 4) return 'strong';
  if (score >= 3) return 'okay';
  return 'low';
}

function answerQualityLabel(score?: number) {
  if (score === undefined) return 'not judged';
  if (score >= 4) return 'good answer';
  if (score >= 3) return 'needs review';
  return 'weak answer';
}

function answerQualityDisplay(score?: number) {
  if (score === undefined) return 'N/A';
  return `${Math.round(score)}/5`;
}

function judgeString(response: ChatResponse, key: string) {
  const value = response.judge?.[key];
  return typeof value === 'string' ? value : undefined;
}

function judgeNumber(response: ChatResponse, key: string) {
  const value = response.judge?.[key];
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function judgeList(response: ChatResponse, key: string) {
  const value = response.judge?.[key];
  if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean);
  if (typeof value === 'string' && value.trim()) return [value];
  return [];
}

function judgeClaimChecks(response: ChatResponse) {
  const value = response.judge?.claim_checks;
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .map((item) => ({
      claim: String(item.claim ?? 'Claim not provided'),
      citations: Array.isArray(item.citations_used)
        ? item.citations_used.map((citation) => String(citation)).join(', ')
        : String(item.citations_used ?? 'No citation listed'),
      support: String(item.support_status ?? 'not assessed'),
      issue: String(item.issue ?? ''),
    }));
}

function strategyLabel(value?: Strategy | string | null) {
  if (value === 'fixed_size') return 'Fixed-size';
  if (value === 'structure_aware') return 'Structure-aware';
  if (value === 'hybrid') return 'Hybrid ensemble';
  return 'Unknown';
}

function AnswerQualityPill({ response }: { response?: ChatResponse }) {
  const score = answerQualityScore(response);
  const level = answerQualityLevel(score);
  return (
    <span className={`confidencePill ${level}`}>
      Answer quality {answerQualityDisplay(score)}
    </span>
  );
}

function JudgeScoreTile({ label, score }: { label: string; score?: number }) {
  const level = answerQualityLevel(score);
  const width = score === undefined ? 0 : Math.max(0, Math.min(100, (score / 5) * 100));
  return (
    <div className={`judgeScoreTile ${level}`}>
      <span>{label}</span>
      <strong>{answerQualityDisplay(score)}</strong>
      <div className="judgeMeter" aria-hidden="true">
        <i style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

function LlmJudgePanel({
  response,
  onBack,
  onClose,
}: {
  response: ChatResponse;
  onBack: () => void;
  onClose: () => void;
}) {
  const overall = answerQualityScore(response);
  const verdict = judgeString(response, 'verdict') ?? 'not judged';
  const confidence = judgeString(response, 'confidence') ?? 'unknown';
  const notes = judgeString(response, 'notes');
  const failureModes = judgeList(response, 'failure_modes');
  const improvements = judgeList(response, 'required_improvements');
  const unsupportedClaims = judgeList(response, 'unsupported_claims');
  const missingCitations = judgeList(response, 'missing_citations');
  const incorrectCitations = judgeList(response, 'incorrect_citations');
  const claimChecks = judgeClaimChecks(response);

  return (
    <>
      <div className="panelHeader">
        <button className="judgeBackButton" onClick={onBack}>
          <ChevronLeft size={17} />
          Evidence
        </button>
        <div className="panelHeaderActions">
          <Sparkles size={18} />
          <button className="iconButton panelCollapseButton" onClick={onClose} title="Hide LLM judge">
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      <div className="judgeHero">
        <span>LLM-as-judge review</span>
        <strong>{answerQualityDisplay(overall)}</strong>
        <div className="judgeHeroMeta">
          <em className={`judgeVerdict ${verdict}`}>{verdict}</em>
          <em>{confidence} confidence</em>
        </div>
      </div>

      <div className="judgeScoreGrid">
        <JudgeScoreTile label="Groundedness" score={judgeNumber(response, 'groundedness_score')} />
        <JudgeScoreTile label="Citation" score={judgeNumber(response, 'citation_score')} />
        <JudgeScoreTile label="Relevance" score={judgeNumber(response, 'relevance_score')} />
        <JudgeScoreTile label="Completeness" score={judgeNumber(response, 'completeness_score')} />
        <JudgeScoreTile label="Clarity" score={judgeNumber(response, 'clarity_score')} />
      </div>

      {notes && (
        <section className="judgeSection">
          <h3>Judge Notes</h3>
          <p>{notes}</p>
        </section>
      )}

      {failureModes.length > 0 && (
        <section className="judgeSection">
          <h3>Failure Modes</h3>
          <div className="judgeChipList">
            {failureModes.map((item) => (
              <span key={item}>{item.replace(/_/g, ' ')}</span>
            ))}
          </div>
        </section>
      )}

      {(improvements.length > 0 || unsupportedClaims.length > 0 || missingCitations.length > 0 || incorrectCitations.length > 0) && (
        <section className="judgeSection">
          <h3>Review Flags</h3>
          <ul className="judgeList">
            {improvements.map((item) => <li key={`improvement-${item}`}>{item}</li>)}
            {unsupportedClaims.map((item) => <li key={`unsupported-${item}`}>Unsupported: {item}</li>)}
            {missingCitations.map((item) => <li key={`missing-${item}`}>Missing citation: {item}</li>)}
            {incorrectCitations.map((item) => <li key={`incorrect-${item}`}>Incorrect citation: {item}</li>)}
          </ul>
        </section>
      )}

      {claimChecks.length > 0 && (
        <section className="judgeSection">
          <h3>Claim Checks</h3>
          <div className="claimCheckList">
            {claimChecks.slice(0, 6).map((item, index) => (
              <article key={`${item.claim}-${index}`}>
                <strong>{item.claim}</strong>
                <span>{item.support}</span>
                <em>{item.citations}</em>
                {item.issue && <p>{item.issue}</p>}
              </article>
            ))}
          </div>
        </section>
      )}

      <details className="judgeRawDetails">
        <summary>Raw judge JSON</summary>
        <pre className="judgeBox">{JSON.stringify(response.judge, null, 2)}</pre>
      </details>
    </>
  );
}

function bytesToKb(bytes: number) {
  return `${Math.round(bytes / 1024).toLocaleString()} KB`;
}

function formatRecentDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function historyItemToResponse(item: ChatHistoryItem): ChatResponse {
  return {
    chat_log_id: item.id,
    session_id: item.session_id,
    question: item.question,
    answer: item.answer,
    chunking_strategy: item.chunking_strategy,
    citations: item.citations,
    evidence: item.evidence ?? [],
    judge: item.judge ?? null,
    retrieval_score: item.retrieval_score,
    refused: item.refused,
    top_k: item.top_k,
    run_judge: item.run_judge,
    retrieved_count: item.retrieved_count,
    latency_ms: {
      embedding: item.embedding_latency_ms,
      vector_query: item.vector_query_latency_ms,
      generation: item.generation_latency_ms,
      judge: item.judge_latency_ms,
      total: item.total_latency_ms,
    },
    models: {
      embedding: item.embedding_model,
      generation: item.generation_model,
      judge: item.judge_model,
    },
  };
}

function LoginScreen({ onLogin }: { onLogin: (user: User) => void }) {
  const [email, setEmail] = useState('demo@example.com');
  const [password, setPassword] = useState('demo1234');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const result = await login(email, password);
      setToken(result.access_token);
      onLogin(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="loginShell">
      <section className="loginPanel">
        <div className="loginBrand">
          <div className="loginBrandMark">K</div>
          <div>
            <strong>Kraken Policy Assistant</strong>
            <span>Academic MVP</span>
          </div>
        </div>
        <h1>Sign in to continue</h1>
        <p>Ask questions over the policy corpus with citation-grounded answers.</p>
        <form onSubmit={submit} className="loginForm">
          <label>
            Email
            <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" />
          </label>
          <label>
            Password
            <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" />
          </label>
          {error && <div className="formError">{error}</div>}
          <button className="primaryButton" disabled={loading}>
            {loading ? <Loader2 className="spin" size={18} /> : <Sparkles size={18} />}
            Sign in
          </button>
        </form>
      </section>
    </main>
  );
}

function StatusPill({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return <span className={ok ? 'statusPill ok' : 'statusPill warn'}>{children}</span>;
}

function AssistantAvatar() {
  return (
    <div className="assistantAvatar" aria-hidden="true">
      K
    </div>
  );
}

function UsagePolicyModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="modalBackdrop" role="dialog" aria-modal="true" aria-labelledby="usage-policy-title">
      <section className="policyModal">
        <div className="modalHeader">
          <div>
            <p className="eyebrow">Usage policy</p>
            <h2 id="usage-policy-title">Terms of Use for the Kraken Policy Assistant</h2>
          </div>
          <button className="iconButton" onClick={onClose} aria-label="Close usage policy">
            Close
          </button>
        </div>
        <div className="policyBody">
          <p>
            This virtual assistant has been developed for an MSc dissertation project to support testing of a
            retrieval-augmented chatbot over selected Kraken policy documents.
          </p>
          <h3>1. Purpose</h3>
          <p>
            The assistant is intended to answer questions using the uploaded policy document corpus. It is a research
            prototype and should be used for general information and user testing only.
          </p>
          <h3>2. Accuracy and limitations</h3>
          <p>
            The assistant may produce incorrect, incomplete, or outdated responses. It can also misunderstand questions
            or cite evidence imperfectly. You should verify important information against the cited source documents.
          </p>
          <h3>3. No professional advice</h3>
          <p>
            Responses do not constitute legal, financial, investment, regulatory, or professional advice. Do not rely on
            the assistant to make financial or compliance decisions.
          </p>
          <h3>4. Responsible use</h3>
          <p>
            Please use the assistant for questions related to the document corpus. Do not submit abusive, illegal,
            confidential, personal, financial, or sensitive information.
          </p>
          <h3>5. Data and feedback</h3>
          <p>
            Questions, answers, ratings, comments, timestamps, and system metadata may be stored for dissertation
            evaluation. Feedback submitted through thumbs up/down may be used to improve and evaluate the prototype.
          </p>
          <h3>6. Source documents</h3>
          <p>
            The assistant answers from the configured policy corpus only. If the relevant information is not present in
            those documents, the assistant may refuse or provide an incomplete answer.
          </p>
        </div>
        <button className="primaryButton modalAction" onClick={onClose}>
          I understand
        </button>
      </section>
    </div>
  );
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [strategy, setStrategy] = useState<Strategy>('structure_aware');
  const [topK, setTopK] = useState(5);
  const [runJudge, setRunJudge] = useState(false);
  const [metadataRerank, setMetadataRerank] = useState(true);
  const [retrievalSettings, setRetrievalSettings] = useState<RetrievalSettings | null>(null);
  const [question, setQuestion] = useState('');
  const [conversation, setConversation] = useState<ConversationItem[]>([]);
  const [recentChats, setRecentChats] = useState<ChatHistorySession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [activeResponse, setActiveResponse] = useState<ChatResponse | null>(null);
  const [loadingAnswer, setLoadingAnswer] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState('');
  const [feedbackMode, setFeedbackMode] = useState<'closed' | 'needs_work'>('closed');
  const [feedbackComment, setFeedbackComment] = useState('');
  const [feedbackStatus, setFeedbackStatus] = useState('');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [showUsagePolicy, setShowUsagePolicy] = useState(false);
  const [showRecentChatsPanel, setShowRecentChatsPanel] = useState(false);
  const [showAdminDashboardPanel, setShowAdminDashboardPanel] = useState(false);
  const [showEvidencePanel, setShowEvidencePanel] = useState(true);
  const [rightPanelView, setRightPanelView] = useState<'evidence' | 'judge'>('evidence');
  const [showAllDocuments, setShowAllDocuments] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);

  const indexed = useMemo(() => {
    if (!status) return false;
    return (status.index_counts.fixed_size ?? 0) > 0 && (status.index_counts.structure_aware ?? 0) > 0;
  }, [status]);

  const isAdmin = user?.role === 'admin';
  const showRecentChats = showRecentChatsPanel;
  const showAdminDashboard = isAdmin && showAdminDashboardPanel;
  const showEvidence = showEvidencePanel;
  const visibleDocuments = showAllDocuments ? documents : documents.slice(0, 7);

  async function refreshAdminData() {
    const [statusResult, docsResult] = await Promise.all([getStatus(), getDocuments()]);
    setStatus(statusResult);
    setDocuments(docsResult.documents);
  }

  async function refreshRecentChats() {
    const result = await getChatHistory();
    setRecentChats(result.items);
  }

  async function openRecentChatsPanel() {
    setShowUserMenu(false);
    setShowAdminDashboardPanel(false);
    setShowRecentChatsPanel(true);
    await refreshRecentChats();
  }

  function applyRetrievalSettings(settings: RetrievalSettings) {
    setRetrievalSettings(settings);
    setStrategy(settings.chunking_strategy);
    setTopK(settings.top_k);
    setRunJudge(settings.run_judge);
    setMetadataRerank(settings.metadata_rerank_enabled);
  }

  async function loadRetrievalSettings() {
    const settings = await getRetrievalSettings();
    applyRetrievalSettings(settings);
  }

  useEffect(() => {
    async function boot() {
      const token = getToken();
      if (!token) {
        setBooting(false);
        return;
      }
      try {
        const current = await me();
        setUser(current);
        setShowAdminDashboardPanel(current.role === 'admin');
        await loadRetrievalSettings();
        if (current.role === 'admin') {
          await refreshAdminData();
        } else {
          await refreshRecentChats();
        }
      } catch {
        clearToken();
      } finally {
        setBooting(false);
      }
    }
    boot();
  }, []);

  useEffect(() => {
    setFeedbackMode('closed');
    setFeedbackComment('');
    setFeedbackStatus('');
    setRightPanelView('evidence');
  }, [activeResponse?.chat_log_id]);

  async function handleLogin(nextUser: User) {
    setUser(nextUser);
    setShowAdminDashboardPanel(nextUser.role === 'admin');
    setShowEvidencePanel(true);
    await loadRetrievalSettings();
    if (nextUser.role === 'admin') {
      await refreshAdminData();
    } else {
      await refreshRecentChats();
    }
  }

  async function handleRetrievalSettingsUpdate(update: Partial<RetrievalSettings>) {
    if (!retrievalSettings) return;
    const nextSettings = { ...retrievalSettings, ...update };
    applyRetrievalSettings(nextSettings);
    setNotice('Saving retrieval setup...');
    try {
      const saved = await updateRetrievalSettings(nextSettings);
      applyRetrievalSettings(saved);
      setNotice('Retrieval setup saved. User accounts will use this configuration.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not save retrieval setup');
      applyRetrievalSettings(retrievalSettings);
    }
  }

  async function handleIngest(force = false) {
    setIndexing(true);
    setNotice('Indexing documents. This can take a few minutes because embeddings are generated for both chunking strategies.');
    try {
      const result = await ingest(force);
      setNotice(`Indexed ${result.counts.fixed_size} fixed chunks and ${result.counts.structure_aware} structure-aware chunks.`);
      await refreshAdminData();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Indexing failed');
    } finally {
      setIndexing(false);
    }
  }

  async function handleUpload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    setNotice('Uploading policy documents. Rebuild indexes after upload so the chatbot can retrieve them.');
    try {
      const result = await uploadDocuments(Array.from(files));
      setNotice(`Uploaded ${result.uploaded.length} document(s). Rebuild indexes before testing the new corpus.`);
      await refreshAdminData();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || loadingAnswer) return;
    setLoadingAnswer(true);
    setQuestion('');
    const userItem: ConversationItem = { id: crypto.randomUUID(), role: 'user', text: trimmed };
    setConversation((items) => [...items, userItem]);

    try {
      const response = await askQuestion(trimmed, activeSessionId);
      setActiveResponse(response);
      setActiveSessionId(response.session_id);
      setShowEvidencePanel(true);
      setRightPanelView('evidence');
      setConversation((items) => [
        ...items,
        { id: crypto.randomUUID(), role: 'assistant', text: response.answer, response },
      ]);
      await refreshRecentChats();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The request failed';
      setConversation((items) => [...items, { id: crypto.randomUUID(), role: 'assistant', text: message }]);
    } finally {
      setLoadingAnswer(false);
    }
  }

  async function handleAsk(event: React.FormEvent) {
    event.preventDefault();
    await submitQuestion(question);
  }

  function logout() {
    clearToken();
    setUser(null);
    setStatus(null);
    setDocuments([]);
    setRetrievalSettings(null);
    setConversation([]);
    setRecentChats([]);
    setActiveSessionId(null);
    setActiveResponse(null);
    setShowRecentChatsPanel(false);
    setShowAdminDashboardPanel(false);
    setShowEvidencePanel(true);
    setRightPanelView('evidence');
    setShowAllDocuments(false);
    setShowUserMenu(false);
  }

  function resetConversation() {
    setConversation([]);
    setActiveResponse(null);
    setActiveSessionId(null);
    setQuestion('');
    setFeedbackMode('closed');
    setFeedbackComment('');
    setFeedbackStatus('');
    setShowEvidencePanel(true);
    setRightPanelView('evidence');
  }

  function handleNewChat() {
    resetConversation();
    setShowRecentChatsPanel(false);
    setShowUserMenu(false);
  }

  async function openRecentChat(item: ChatHistorySession) {
    const result = await getChatSession(item.id);
    const restoredConversation = result.items.flatMap((historyItem) => {
      const response = historyItemToResponse(historyItem);
      return [
        { id: `history-question-${historyItem.id}`, role: 'user' as const, text: historyItem.question },
        { id: `history-answer-${historyItem.id}`, role: 'assistant' as const, text: historyItem.answer, response },
      ];
    });
    const responseItems = restoredConversation.filter((entry) => entry.role === 'assistant' && entry.response);
    const lastResponse = responseItems.length > 0 ? responseItems[responseItems.length - 1].response ?? null : null;
    setActiveResponse(lastResponse);
    setActiveSessionId(item.id);
    setShowEvidencePanel(true);
    setRightPanelView('evidence');
    setConversation(restoredConversation);
  }

  async function handleDeleteRecentChat(sessionId: number) {
    await deleteChatHistoryItem(sessionId);
    setRecentChats((items) => items.filter((item) => item.id !== sessionId));
    if (activeSessionId === sessionId) {
      resetConversation();
    }
  }

  async function handleClearRecentChats() {
    await clearChatHistory();
    setRecentChats([]);
    resetConversation();
  }

  async function handleFeedback(rating: number, feedbackType: 'helpful' | 'needs_work', comment?: string) {
    if (!activeResponse || submittingFeedback) return;
    setSubmittingFeedback(true);
    setFeedbackStatus('');
    try {
      await sendFeedback(activeResponse.chat_log_id, rating, comment, feedbackType);
      setFeedbackStatus(rating >= 4 ? 'Thanks, feedback saved.' : 'Thanks, your note was saved.');
      setFeedbackMode('closed');
      setFeedbackComment('');
    } catch (err) {
      setFeedbackStatus(err instanceof Error ? err.message : 'Feedback could not be saved.');
    } finally {
      setSubmittingFeedback(false);
    }
  }

  if (booting) {
    return (
      <main className="boot">
        <Loader2 className="spin" />
      </main>
    );
  }

  if (!user) {
    return <LoginScreen onLogin={handleLogin} />;
  }

  return (
    <main
      className={`appShell krakenShell ${isAdmin ? 'adminShell' : 'userShell'} ${
        showAdminDashboard ? 'withAdminDashboard' : ''
      } ${showRecentChats ? 'withRecentChats' : ''} ${showEvidence ? 'withEvidence' : ''}`}
    >
      {showUsagePolicy && <UsagePolicyModal onClose={() => setShowUsagePolicy(false)} />}
      {showAdminDashboard && (
      <aside className="sidebar adminDashboardPanel">
        <div className="sidebarTop">
          <div className="productLockup">
            <div className="krakenMark smallMark">K</div>
            <div>
              <strong>Admin dashboard</strong>
              <span>Corpus and retrieval setup</span>
            </div>
          </div>
          <button className="iconButton panelCollapseButton" onClick={() => setShowAdminDashboardPanel(false)} title="Hide admin dashboard">
            <ChevronLeft size={18} />
          </button>
        </div>

        <section className="controlSection">
          <div className="sectionTitle">
            <Database size={17} />
            Corpus Status
          </div>
          <div className="statusStack">
            <StatusPill ok={Boolean(status?.pdf_dir_exists)}>
              {status?.pdf_dir_exists ? 'PDF folder found' : 'PDF folder missing'}
            </StatusPill>
            <StatusPill ok={Boolean(status?.openai_key_configured)}>
              {status?.openai_key_configured ? 'OpenAI key ready' : 'OpenAI key missing'}
            </StatusPill>
            <StatusPill ok={indexed}>{indexed ? 'Indexes ready' : 'Needs indexing'}</StatusPill>
          </div>
          <div className="countGrid">
            <span>Fixed</span>
            <strong>{status?.index_counts.fixed_size ?? 0}</strong>
            <span>Structure</span>
            <strong>{status?.index_counts.structure_aware ?? 0}</strong>
          </div>
          <button className="secondaryButton" disabled={indexing} onClick={() => handleIngest(!indexed)}>
            {indexing ? <Loader2 className="spin" size={17} /> : <RefreshCw size={17} />}
            {indexed ? 'Refresh indexes' : 'Build indexes'}
          </button>
          {notice && <p className="notice">{notice}</p>}
        </section>

        <section className="controlSection">
          <div className="sectionTitle">
            <Search size={17} />
            Retrieval Setup
          </div>
          <div className="segmented">
            <button
              className={strategy === 'structure_aware' ? 'selected' : ''}
              onClick={() => handleRetrievalSettingsUpdate({ chunking_strategy: 'structure_aware' })}
            >
              Structure-aware
            </button>
            <button
              className={strategy === 'fixed_size' ? 'selected' : ''}
              onClick={() => handleRetrievalSettingsUpdate({ chunking_strategy: 'fixed_size' })}
            >
              Fixed-size
            </button>
            <button
              className={strategy === 'hybrid' ? 'selected' : ''}
              onClick={() => handleRetrievalSettingsUpdate({ chunking_strategy: 'hybrid' })}
            >
              Hybrid
            </button>
          </div>
          <p className="strategyHint">
            Hybrid queries both chunk indexes, removes near-duplicates, then reranks with document and section metadata.
          </p>
          <label className="rangeLabel">
            Top K
            <input
              type="range"
              min="1"
              max="10"
              value={topK}
              onChange={(event) => handleRetrievalSettingsUpdate({ top_k: Number(event.target.value) })}
            />
            <strong>{topK}</strong>
          </label>
          <label className="switchRow">
            <input
              type="checkbox"
              checked={runJudge}
              onChange={(event) => handleRetrievalSettingsUpdate({ run_judge: event.target.checked })}
            />
            LLM-as-judge validation
          </label>
          <label className="switchRow">
            <input
              type="checkbox"
              checked={metadataRerank}
              onChange={(event) => handleRetrievalSettingsUpdate({ metadata_rerank_enabled: event.target.checked })}
            />
            Metadata reranking
          </label>
        </section>

        <section className="controlSection documentsList">
          <div className="sectionTitle">
            <BookOpen size={17} />
            Documents
          </div>
          <label className="uploadDrop">
            <input
              type="file"
              accept="application/pdf,.pdf"
              multiple
              onChange={(event) => {
                handleUpload(event.target.files);
                event.target.value = '';
              }}
              disabled={uploading}
            />
            {uploading ? 'Uploading...' : 'Upload PDF documents'}
          </label>
          {visibleDocuments.map((doc) => (
            <a
              className="docRow"
              key={doc.file_name}
              href={getDocumentUrl(doc.file_name)}
              download={doc.file_name}
            >
              <FileText size={15} />
              <span>{doc.file_name}</span>
              <Download size={14} className="docDownloadIcon" />
              <em>{bytesToKb(doc.bytes)}</em>
            </a>
          ))}
          {documents.length > 7 && (
            <button className="showMoreDocsButton" onClick={() => setShowAllDocuments((open) => !open)}>
              {showAllDocuments ? 'Show fewer documents' : `+ ${documents.length - 7} more documents`}
            </button>
          )}
        </section>
      </aside>
      )}

      {showRecentChats && (
        <aside className="recentChatsPanel">
          <div className="recentHeader">
            <div>
              <h2>Recent chats</h2>
            </div>
            <div className="recentActions">
              <button className="historyIconButton" onClick={() => setShowRecentChatsPanel(false)} title="Hide recent chats">
                <ChevronLeft size={15} />
              </button>
              <button className="historyActionButton" onClick={refreshRecentChats} title="Refresh recent chats">
                <RefreshCw size={15} />
                Refresh
              </button>
              {recentChats.length > 0 && (
                <button className="historyIconButton danger" onClick={handleClearRecentChats} title="Clear recent chats">
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          </div>
          <div className="recentChatList">
            {recentChats.slice(0, 12).map((item) => (
              <div
                key={item.id}
                className={activeSessionId === item.id ? 'recentChatItem active' : 'recentChatItem'}
              >
                <button className="recentChatOpen" onClick={() => openRecentChat(item)}>
                  <span>{item.title}</span>
                  <em>
                    {item.message_count} {item.message_count === 1 ? 'question' : 'questions'} |{' '}
                    {formatRecentDate(item.updated_at)}
                  </em>
                </button>
                <button
                  className="historyIconButton"
                  onClick={() => handleDeleteRecentChat(item.id)}
                  title="Delete this chat"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {recentChats.length === 0 && <p className="recentEmpty">No recent chats yet.</p>}
          </div>
        </aside>
      )}

      <section className="chatColumn">
        <header className="chatHeader">
          <div className="krakenLockup">
            <div className="krakenMark">K</div>
            <div>
              <strong>Kraken Policy Assistant</strong>
              <span>{isAdmin ? 'Admin workspace' : 'Academic MVP'}</span>
            </div>
          </div>
          <div className="headerActions">
            <div className="userBadge">
              <CheckCircle2 size={16} />
              {user.email}
              {isAdmin && <span>Admin</span>}
            </div>
            <div className="userMenu">
              <button
                className="menuTrigger"
                onClick={() => setShowUserMenu((open) => !open)}
                aria-haspopup="menu"
                aria-expanded={showUserMenu}
              >
                <MoreVertical size={18} />
              </button>
              {showUserMenu && (
                <div className="menuContent" role="menu">
                  <button onClick={handleNewChat} role="menuitem">
                    <Plus size={16} />
                    New chat
                  </button>
                  <button onClick={openRecentChatsPanel} role="menuitem">
                    <MessageSquareText size={16} />
                    Recent chats
                  </button>
                  {isAdmin && (
                    <button
                      onClick={() => {
                        setShowAdminDashboardPanel(true);
                        setShowRecentChatsPanel(false);
                        setShowUserMenu(false);
                      }}
                      role="menuitem"
                    >
                      <LayoutDashboard size={16} />
                      Admin dashboard
                    </button>
                  )}
                  <button onClick={logout} role="menuitem">
                    <LogOut size={16} />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <section className="conversation">
          {conversation.length === 0 && (
            <>
              <article className="message assistant welcomeMessage">
                <AssistantAvatar />
                <div className="messageBody">
                  <div className="messageLabel">Kraken Policy Assistant</div>
                  <p>
                    Hi,
                    {'\n'}Lovely to meet you! I'm your virtual assistant.
                    {'\n\n'}I'm still learning, so I might not always get things right. Help me improve by rating my
                    responses with a thumbs up or down.
                  </p>
                </div>
              </article>
              <article className="message assistant promptMessage continuationMessage">
                <div className="messageBody">
                  <p>How can I help you today?</p>
                </div>
              </article>
              <div className="starterPanel">
                <div className="suggestedQuestions">
                  {SUGGESTED_QUESTIONS.map((suggestedQuestion) => (
                    <button
                      key={suggestedQuestion}
                      onClick={() => submitQuestion(suggestedQuestion)}
                      disabled={loadingAnswer}
                    >
                      <Sparkles size={16} />
                      <span>{suggestedQuestion}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          {conversation.map((item, index) => {
            const showAssistantAvatar = item.role === 'assistant' && (index === 0 || conversation[index - 1].role !== 'assistant');
            return (
            <article
              className={`message ${item.role} ${item.role === 'assistant' && !showAssistantAvatar ? 'continuationMessage' : ''}`}
              key={item.id}
              onClick={() => {
                if (item.response) {
                  setActiveResponse(item.response);
                  setShowEvidencePanel(true);
                  setRightPanelView('evidence');
                }
              }}
            >
              {showAssistantAvatar && <AssistantAvatar />}
              <div className="messageBody">
              <div className="messageLabel">{item.role === 'user' ? 'You' : 'Kraken Policy Assistant'}</div>
              <p>{item.text}</p>
              {item.response && (
                <div className="answerMeta">
                  <AnswerQualityPill response={item.response} />
                  {isAdmin && <span>{strategyLabel(item.response.chunking_strategy)}</span>}
                  {isAdmin && <span>Retrieval {scorePercent(item.response.retrieval_score)}</span>}
                  {item.response.refused && <span className="warningText">refused</span>}
                </div>
              )}
              {item.response && !isAdmin && (
                <div className="compactSources">
                  {item.response.citations.slice(0, 3).map((citation) => (
                    <a
                      key={citation.chunk_id}
                      href={getDocumentUrl(citation.file_name, citation.page_start)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {citation.label}: {citation.file_name}, p. {citation.page_start}
                    </a>
                  ))}
                </div>
              )}
              {item.response && !isAdmin && activeResponse?.chat_log_id === item.response.chat_log_id && (
                <div className="inlineFeedback" onClick={(event) => event.stopPropagation()}>
                  <button disabled={submittingFeedback} onClick={() => handleFeedback(5, 'helpful')}>
                    <ThumbsUp size={16} />
                    <span>Helpful</span>
                  </button>
                  <button disabled={submittingFeedback} onClick={() => setFeedbackMode('needs_work')}>
                    <ThumbsDown size={16} />
                    <span>Needs work</span>
                  </button>
                  {feedbackMode === 'needs_work' && (
                    <form
                      className="feedbackForm compact"
                      onSubmit={(event) => {
                        event.preventDefault();
                        handleFeedback(2, 'needs_work', feedbackComment.trim());
                      }}
                    >
                      <textarea
                        value={feedbackComment}
                        onChange={(event) => setFeedbackComment(event.target.value)}
                        placeholder="What needs work?"
                        rows={3}
                      />
                      <button type="submit" disabled={submittingFeedback || !feedbackComment.trim()}>
                        Save note
                      </button>
                    </form>
                  )}
                  {feedbackStatus && <p className="feedbackStatus">{feedbackStatus}</p>}
                </div>
              )}
              </div>
            </article>
            );
          })}
          {loadingAnswer && (
            <article
              className={`message assistant typingMessage ${
                conversation.length > 0 && conversation[conversation.length - 1].role === 'assistant'
                  ? 'continuationMessage'
                  : ''
              }`}
            >
              {conversation.length === 0 || conversation[conversation.length - 1].role !== 'assistant' ? (
                <AssistantAvatar />
              ) : null}
              <div className="messageBody">
                <div className="messageLabel">Kraken Policy Assistant</div>
                <p>
                  I'm checking the policy documents
                  <span className="typingDots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                </p>
              </div>
            </article>
          )}
        </section>

        <form className="askBar" onSubmit={handleAsk}>
          <input
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="Type your message here..."
          />
          <button className="primaryButton sendButton" disabled={loadingAnswer || !question.trim()} aria-label="Send message">
            <Send size={20} />
          </button>
        </form>
        {!isAdmin && (
          <footer className="chatDisclaimer">
            This AI chatbot can make mistakes. Please see our usage policy{' '}
            <a
              href="#usage-policy"
              onClick={(event) => {
                event.preventDefault();
                setShowUsagePolicy(true);
              }}
            >
              here
            </a>
            .
          </footer>
        )}
      </section>

      {showEvidence && (
      <aside className="evidencePanel">
        {rightPanelView === 'judge' && activeResponse ? (
          <LlmJudgePanel
            response={activeResponse}
            onBack={() => setRightPanelView('evidence')}
            onClose={() => setShowEvidencePanel(false)}
          />
        ) : (
        <>
        <div className="panelHeader">
          <h2>Evidence</h2>
          <div className="panelHeaderActions">
            {activeResponse?.refused ? <AlertCircle size={18} /> : <ShieldCheck size={18} />}
            <button className="iconButton panelCollapseButton" onClick={() => setShowEvidencePanel(false)} title="Hide evidence">
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
        {!activeResponse && <p className="muted">Select an answer to inspect citations and retrieved chunks.</p>}
        {activeResponse && (
          <>
            <div className="metricCard">
              <span>Answer quality score</span>
              <strong>{answerQualityDisplay(answerQualityScore(activeResponse))}</strong>
              <em>{answerQualityLabel(answerQualityScore(activeResponse))}</em>
              <AnswerQualityPill response={activeResponse} />
              <button
                className="judgeToggleButton"
                disabled={!activeResponse.judge}
                onClick={() => setRightPanelView('judge')}
              >
                <Sparkles size={15} />
                {activeResponse.judge ? 'View LLM judge' : 'LLM judge not run'}
              </button>
            </div>
            <div className="metricCard">
              <span>Experiment settings</span>
              <strong>{strategyLabel(activeResponse.chunking_strategy)}</strong>
              <em>
                top K {activeResponse.top_k ?? topK}
                {activeResponse.latency_ms?.total ? ` | ${activeResponse.latency_ms.total} ms` : ''}
              </em>
            </div>
            <div className="citationList">
              {activeResponse.evidence.length > 0 ? activeResponse.evidence.map((item) => (
                <details key={item.chunk_id} open={item.label === 'C1'}>
                  <summary>
                    <span>{item.label}</span>
                    <strong>{item.section_title}</strong>
                  </summary>
                  <p className="citationSource">
                    {item.file_name}, pages {item.page_start}-{item.page_end}
                    {item.source_strategy ? ` | ${strategyLabel(item.source_strategy)}` : ''}
                  </p>
                  <div className="chunkScoreGrid">
                    <span>
                      Retrieval match
                      <strong>{scorePercent(item.score)}</strong>
                    </span>
                    <span>
                      Vector
                      <strong>{scorePercent(item.vector_score ?? undefined)}</strong>
                    </span>
                    <span>
                      Metadata boost
                      <strong>{boostLabel(item.metadata_boost)}</strong>
                    </span>
                  </div>
                  <a
                    className="documentLink"
                    href={getDocumentUrl(item.file_name, item.page_start)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open PDF at page {item.page_start}
                  </a>
                  <p className="chunkText">{item.text}</p>
                </details>
              )) : activeResponse.citations.map((item) => (
                <details key={item.chunk_id} open={item.label === 'C1'}>
                  <summary>
                    <span>{item.label}</span>
                    <strong>{item.section_title}</strong>
                  </summary>
                  <p className="citationSource">
                    {item.file_name}, pages {item.page_start}-{item.page_end}
                    {item.source_strategy ? ` | ${strategyLabel(item.source_strategy)}` : ''}
                  </p>
                  <div className="chunkScoreGrid">
                    <span>
                      Retrieval match
                      <strong>{scorePercent(item.score)}</strong>
                    </span>
                    <span>
                      Vector
                      <strong>{scorePercent(item.vector_score ?? undefined)}</strong>
                    </span>
                    <span>
                      Metadata boost
                      <strong>{boostLabel(item.metadata_boost)}</strong>
                    </span>
                  </div>
                  <a
                    className="documentLink"
                    href={getDocumentUrl(item.file_name, item.page_start)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open PDF at page {item.page_start}
                  </a>
                  <p className="chunkText muted">Excerpt was not stored for this older chat history item.</p>
                </details>
              ))}
            </div>
            {isAdmin && (
              <div className="feedbackRow">
                <button disabled={submittingFeedback} onClick={() => handleFeedback(5, 'helpful')}>
                  Helpful
                </button>
                <button disabled={submittingFeedback} onClick={() => setFeedbackMode('needs_work')}>
                  Needs work
                </button>
              </div>
            )}
            {isAdmin && feedbackMode === 'needs_work' && (
              <form
                className="feedbackForm"
                onSubmit={(event) => {
                  event.preventDefault();
                  handleFeedback(2, 'needs_work', feedbackComment.trim());
                }}
              >
                <label>
                  What needs work?
                  <textarea
                    value={feedbackComment}
                    onChange={(event) => setFeedbackComment(event.target.value)}
                    placeholder="Example: citation did not support the answer, answer was too vague, wrong document retrieved..."
                    rows={4}
                  />
                </label>
                <div className="feedbackActions">
                  <button type="button" onClick={() => setFeedbackMode('closed')} disabled={submittingFeedback}>
                    Cancel
                  </button>
                  <button type="submit" disabled={submittingFeedback || !feedbackComment.trim()}>
                    {submittingFeedback ? 'Saving...' : 'Save note'}
                  </button>
                </div>
              </form>
            )}
            {feedbackStatus && <p className="feedbackStatus">{feedbackStatus}</p>}
          </>
        )}
        </>
        )}
      </aside>
      )}
    </main>
  );
}
