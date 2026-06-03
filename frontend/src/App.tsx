import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Database,
  FileText,
  Loader2,
  LogOut,
  MessageSquareText,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  askQuestion,
  clearToken,
  getDocuments,
  getStatus,
  getToken,
  getDocumentUrl,
  ingest,
  login,
  me,
  sendFeedback,
  setToken,
} from './api';
import type { ChatResponse, DocumentItem, StatusResponse, Strategy, User } from './types';

interface ConversationItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  response?: ChatResponse;
}

function scoreLabel(score?: number) {
  if (score === undefined) return 'not indexed';
  if (score >= 0.72) return 'strong match';
  if (score >= 0.45) return 'usable match';
  return 'weak match';
}

function bytesToKb(bytes: number) {
  return `${Math.round(bytes / 1024).toLocaleString()} KB`;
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
        <div className="brandMark">
          <ShieldCheck size={28} />
        </div>
        <h1>Kraken Policy Assistant</h1>
        <p>Sign in to query the local policy corpus with grounded answers and citations.</p>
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

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [strategy, setStrategy] = useState<Strategy>('structure_aware');
  const [topK, setTopK] = useState(5);
  const [runJudge, setRunJudge] = useState(false);
  const [question, setQuestion] = useState('');
  const [conversation, setConversation] = useState<ConversationItem[]>([]);
  const [activeResponse, setActiveResponse] = useState<ChatResponse | null>(null);
  const [loadingAnswer, setLoadingAnswer] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [notice, setNotice] = useState('');
  const [feedbackMode, setFeedbackMode] = useState<'closed' | 'needs_work'>('closed');
  const [feedbackComment, setFeedbackComment] = useState('');
  const [feedbackStatus, setFeedbackStatus] = useState('');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);

  const indexed = useMemo(() => {
    if (!status) return false;
    return (status.index_counts.fixed_size ?? 0) > 0 && (status.index_counts.structure_aware ?? 0) > 0;
  }, [status]);

  async function refresh() {
    const [statusResult, docsResult] = await Promise.all([getStatus(), getDocuments()]);
    setStatus(statusResult);
    setDocuments(docsResult.documents);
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
        await refresh();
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
  }, [activeResponse?.chat_log_id]);

  async function handleLogin(nextUser: User) {
    setUser(nextUser);
    await refresh();
  }

  async function handleIngest(force = false) {
    setIndexing(true);
    setNotice('Indexing documents. This can take a few minutes because embeddings are generated for both chunking strategies.');
    try {
      const result = await ingest(force);
      setNotice(`Indexed ${result.counts.fixed_size} fixed chunks and ${result.counts.structure_aware} structure-aware chunks.`);
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Indexing failed');
    } finally {
      setIndexing(false);
    }
  }

  async function handleAsk(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || loadingAnswer) return;
    setLoadingAnswer(true);
    setQuestion('');
    const userItem: ConversationItem = { id: crypto.randomUUID(), role: 'user', text: trimmed };
    setConversation((items) => [...items, userItem]);

    try {
      const response = await askQuestion(trimmed, strategy, topK, runJudge);
      setActiveResponse(response);
      setConversation((items) => [
        ...items,
        { id: crypto.randomUUID(), role: 'assistant', text: response.answer, response },
      ]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The request failed';
      setConversation((items) => [...items, { id: crypto.randomUUID(), role: 'assistant', text: message }]);
    } finally {
      setLoadingAnswer(false);
    }
  }

  function logout() {
    clearToken();
    setUser(null);
    setConversation([]);
    setActiveResponse(null);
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
    <main className="appShell">
      <aside className="sidebar">
        <div className="sidebarTop">
          <div className="productLockup">
            <div className="brandMark small">
              <ShieldCheck size={21} />
            </div>
            <div>
              <strong>Kraken RAG</strong>
              <span>Policy assistant</span>
            </div>
          </div>
          <button className="iconButton" onClick={logout} title="Sign out">
            <LogOut size={18} />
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
              onClick={() => setStrategy('structure_aware')}
            >
              Structure-aware
            </button>
            <button className={strategy === 'fixed_size' ? 'selected' : ''} onClick={() => setStrategy('fixed_size')}>
              Fixed-size
            </button>
          </div>
          <label className="rangeLabel">
            Top K
            <input type="range" min="1" max="10" value={topK} onChange={(event) => setTopK(Number(event.target.value))} />
            <strong>{topK}</strong>
          </label>
          <label className="switchRow">
            <input type="checkbox" checked={runJudge} onChange={(event) => setRunJudge(event.target.checked)} />
            LLM-as-judge validation
          </label>
        </section>

        <section className="controlSection documentsList">
          <div className="sectionTitle">
            <BookOpen size={17} />
            Documents
          </div>
          {documents.slice(0, 7).map((doc) => (
            <div className="docRow" key={doc.file_name}>
              <FileText size={15} />
              <span>{doc.file_name}</span>
              <em>{bytesToKb(doc.bytes)}</em>
            </div>
          ))}
          {documents.length > 7 && <p className="muted">+ {documents.length - 7} more documents</p>}
        </section>
      </aside>

      <section className="chatColumn">
        <header className="chatHeader">
          <div>
            <p className="eyebrow">Citation-grounded compliance search</p>
            <h1>Ask questions over Kraken policy documents</h1>
          </div>
          <div className="userBadge">
            <CheckCircle2 size={16} />
            {user.email}
          </div>
        </header>

        <section className="conversation">
          {conversation.length === 0 && (
            <div className="emptyState">
              <MessageSquareText size={34} />
              <h2>Start with a policy question</h2>
              <p>Try asking about custody, order execution, risk disclosures, transfer services, or privacy obligations.</p>
            </div>
          )}
          {conversation.map((item) => (
            <article className={`message ${item.role}`} key={item.id} onClick={() => item.response && setActiveResponse(item.response)}>
              <div className="messageLabel">{item.role === 'user' ? 'You' : 'Assistant'}</div>
              <p>{item.text}</p>
              {item.response && (
                <div className="answerMeta">
                  <span>{item.response.chunking_strategy.replace('_', ' ')}</span>
                  <span>{scoreLabel(item.response.retrieval_score)}</span>
                  {item.response.refused && <span className="warningText">refused</span>}
                </div>
              )}
            </article>
          ))}
          {loadingAnswer && (
            <article className="message assistant">
              <Loader2 className="spin" />
              <p>Retrieving evidence and drafting an answer...</p>
            </article>
          )}
        </section>

        <form className="askBar" onSubmit={handleAsk}>
          <input
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="Ask: What does the custody statement say about safeguarding client crypto-assets?"
          />
          <button className="primaryButton" disabled={loadingAnswer || !question.trim()}>
            <Search size={18} />
            Ask
          </button>
        </form>
      </section>

      <aside className="evidencePanel">
        <div className="panelHeader">
          <h2>Evidence</h2>
          {activeResponse?.refused ? <AlertCircle size={18} /> : <ShieldCheck size={18} />}
        </div>
        {!activeResponse && <p className="muted">Select an answer to inspect citations and retrieved chunks.</p>}
        {activeResponse && (
          <>
            <div className="metricCard">
              <span>Best retrieval score</span>
              <strong>{activeResponse.retrieval_score.toFixed(3)}</strong>
              <em>{scoreLabel(activeResponse.retrieval_score)}</em>
            </div>
            <div className="metricCard">
              <span>Experiment settings</span>
              <strong>{activeResponse.chunking_strategy.replace('_', ' ')}</strong>
              <em>
                top K {activeResponse.top_k ?? topK}
                {activeResponse.latency_ms?.total ? ` | ${activeResponse.latency_ms.total} ms` : ''}
              </em>
            </div>
            <div className="citationList">
              {activeResponse.evidence.map((item) => (
                <details key={item.chunk_id} open={item.label === 'C1'}>
                  <summary>
                    <span>{item.label}</span>
                    <strong>{item.section_title}</strong>
                  </summary>
                  <p className="citationSource">
                    {item.file_name}, pages {item.page_start}-{item.page_end}
                  </p>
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
              ))}
            </div>
            {activeResponse.judge && (
              <pre className="judgeBox">{JSON.stringify(activeResponse.judge, null, 2)}</pre>
            )}
            <div className="feedbackRow">
              <button disabled={submittingFeedback} onClick={() => handleFeedback(5, 'helpful')}>
                Helpful
              </button>
              <button disabled={submittingFeedback} onClick={() => setFeedbackMode('needs_work')}>
                Needs work
              </button>
            </div>
            {feedbackMode === 'needs_work' && (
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
      </aside>
    </main>
  );
}
