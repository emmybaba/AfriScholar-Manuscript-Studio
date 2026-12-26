import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useGenerateArticle, type ArticleDraft, type ArticleGenerationInput } from '@workspace/api-client-react';
import { AlertCircle, ArrowDownToLine, Check, Clipboard, FileText, FileUp, LoaderCircle, LockKeyhole, Plus, Save, Sparkles, Trash2 } from 'lucide-react';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import NotFound from '@/pages/not-found';

const queryClient = new QueryClient();
const STORAGE_KEY = 'thesis-to-article-drafts-v1';
const WORDS_PER_PAGE = 250;

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type SavedDraft = {
  id: string;
  draft: ArticleDraft;
  updatedAt: string;
};

const blankInput: ArticleGenerationInput = {
  sourceTitle: '',
  sourceText: '',
  targetPages: 6,
  journalStyle: 'IMRaD',
  discipline: '',
  journalName: '',
  additionalInstructions: '',
};

function wordsIn(text: string) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function draftWordCount(draft: ArticleDraft) {
  return wordsIn([draft.title, draft.abstract, draft.keywords.join(' '), draft.manuscript].join(' '));
}

function makeId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function AppWorkspace() {
  const [input, setInput] = useState<ArticleGenerationInput>(blankInput);
  const [activeDraft, setActiveDraft] = useState<ArticleDraft | null>(null);
  const [savedDrafts, setSavedDrafts] = useState<SavedDraft[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      return stored ? JSON.parse(stored) as SavedDraft[] : [];
    } catch {
      return [];
    }
  });
  const [activeId, setActiveId] = useState<string | null>(null);
  const [fileMessage, setFileMessage] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const generateArticle = useGenerateArticle();
  const targetWords = input.targetPages * WORDS_PER_PAGE;
  const sourceWords = wordsIn(input.sourceText);
  const manuscriptWords = activeDraft ? wordsIn(activeDraft.manuscript) : 0;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(savedDrafts));
    } catch {
      // Keep editing available when browser storage is full or unavailable.
    }
  }, [savedDrafts]);

  useEffect(() => {
    if (!activeDraft || !activeId) return;
    setSavedDrafts((current) => {
      const next: SavedDraft = { id: activeId, draft: activeDraft, updatedAt: new Date().toISOString() };
      const exists = current.some((item) => item.id === activeId);
      return exists
        ? current.map((item) => (item.id === activeId ? next : item))
        : [next, ...current];
    });
  }, [activeDraft, activeId]);

  const setField = <K extends keyof ArticleGenerationInput>(key: K, value: ArticleGenerationInput[K]) => {
    setInput((current) => ({ ...current, [key]: value }));
  };

  const handleGenerate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (input.sourceText.trim().length < 100) return;
    generateArticle.mutate(
      { data: input },
      {
        onSuccess: (result) => {
          const id = makeId();
          setActiveId(id);
          setActiveDraft(result);
        },
      },
    );
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/\.(txt|md|pdf|docx)$/i.test(file.name)) {
      setFileMessage('Choose a PDF, DOCX, TXT, or Markdown file.');
      event.target.value = '';
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setFileMessage('This file is larger than 30 MB. Choose a smaller file or paste selected sections.');
      event.target.value = '';
      return;
    }
    try {
      let text = '';
      if (/\.(txt|md)$/i.test(file.name)) {
        text = await file.text();
      } else if (/\.docx$/i.test(file.name)) {
        const extracted = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
        text = extracted.value;
      } else {
        const document = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
        const pages: string[] = [];
        for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
          const page = await document.getPage(pageNumber);
          const content = await page.getTextContent();
          pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
        }
        text = pages.join('\n\n');
      }
      if (!text.trim()) {
        setFileMessage('No selectable text was found in that file. For scanned PDFs, run OCR first or paste the text.');
        event.target.value = '';
        return;
      }
      if (text.length > 100000) {
        setFileMessage('This document contains more than 100,000 characters. Paste the chapters or sections you want to adapt.');
        event.target.value = '';
        return;
      }
      setField('sourceText', text);
      if (!input.sourceTitle.trim()) setField('sourceTitle', file.name.replace(/\.(txt|md|pdf|docx)$/i, '').replace(/[-_]/g, ' '));
      setFileMessage(`${file.name} added`);
    } catch {
      setFileMessage('That file could not be read. Check that it is a valid PDF, DOCX, TXT, or Markdown document.');
    }
    event.target.value = '';
  };

  const updateDraft = (change: Partial<ArticleDraft>) => {
    setActiveDraft((draft) => {
      if (!draft) return draft;
      const updated = { ...draft, ...change };
      const wordCount = draftWordCount(updated);
      return { ...updated, wordCount, estimatedPages: Math.max(1, Math.ceil(wordCount / WORDS_PER_PAGE)) };
    });
  };

  const openDraft = (item: SavedDraft) => {
    setActiveId(item.id);
    setActiveDraft(item.draft);
    setCopyMessage('');
  };

  const createNew = () => {
    setActiveId(null);
    setActiveDraft(null);
    setCopyMessage('');
  };

  const removeDraft = (id: string) => {
    if (!window.confirm('Delete this locally saved draft? This cannot be undone.')) return;
    setSavedDrafts((current) => current.filter((item) => item.id !== id));
    if (activeId === id) {
      setActiveId(null);
      setActiveDraft(null);
    }
  };

  const exportDraft = () => {
    if (!activeDraft) return;
    const content = `${activeDraft.title}\n\nABSTRACT\n${activeDraft.abstract}\n\nKEYWORDS\n${activeDraft.keywords.join(', ')}\n\nMANUSCRIPT\n${activeDraft.manuscript}\n`;
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(activeDraft.title || 'article-draft').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'article-draft'}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const copyDraft = async () => {
    if (!activeDraft) return;
    const text = `${activeDraft.title}\n\nABSTRACT\n${activeDraft.abstract}\n\nKEYWORDS\n${activeDraft.keywords.join(', ')}\n\nMANUSCRIPT\n${activeDraft.manuscript}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopyMessage('Copied to clipboard');
      window.setTimeout(() => setCopyMessage(''), 2200);
    } catch {
      setCopyMessage('Clipboard access is unavailable in this browser');
    }
  };

  const savedLabel = useMemo(() => (activeDraft ? 'Saved in this browser' : 'Private workspace'), [activeDraft]);
  const errorText = generateArticle.error instanceof Error
    ? generateArticle.error.message
    : 'We couldn’t create the draft just now. Check your connection and try again.';

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand" data-testid="text-brand"><span className="brand-mark">t</span><span>thesis<span style={{ color: 'hsl(var(--primary))' }}>/</span>article</span></div>
        <div className="topbar-meta"><span className="live-dot" /><span>Research, shaped for publication</span></div>
      </header>

      <div className="workspace">
        <section className="page-intro">
          <div>
            <div className="eyebrow">A thoughtful first draft</div>
            <h1>From thesis to<br />journal article.</h1>
            <p>Bring your research into focus. Keep the evidence, citations, and nuance that make it yours.</p>
          </div>
          <div className="privacy-note"><LockKeyhole size={14} strokeWidth={1.8} /><span>{savedLabel}</span></div>
        </section>

        <div className="workspace-grid">
          <section className="panel left-panel" aria-label="Source and article settings">
            <div className="panel-head">
              <div className="panel-title"><span className="step-number">01</span><span>Set up your article</span></div>
              <span className="panel-kicker">SOURCE → SHAPE</span>
            </div>
            <form className="form-body" onSubmit={handleGenerate}>
              <div className="field">
                <label htmlFor="source-title">Thesis or dissertation title <span className="field-hint">Optional</span></label>
                <input id="source-title" className="text-input" data-testid="input-source-title" maxLength={300} value={input.sourceTitle} onChange={(event) => setField('sourceTitle', event.target.value)} placeholder="The title of your original research" />
              </div>
              <div className="field">
                <label htmlFor="source-text">Your source research <span className="field-hint">At least 100 characters</span></label>
                <textarea id="source-text" className="text-area source-area" data-testid="input-source-text" maxLength={100000} value={input.sourceText} onChange={(event) => setField('sourceText', event.target.value)} placeholder="Paste your thesis, key chapters, or the sections you want to reshape. Include citations and references as they appear in your source." />
                <div className="source-tools">
                  <label className="import-button" htmlFor="source-file"><FileUp size={14} />Import a document</label>
                  <input ref={fileRef} id="source-file" data-testid="input-source-file" type="file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown" onChange={handleFile} hidden />
                  <span className="source-word-count" data-testid="text-source-word-count">{sourceWords.toLocaleString()} words</span>
                </div>
                {fileMessage && <div className="source-tools" role="status" data-testid="status-file-import">{fileMessage}</div>}
                <p className="source-hint">PDF and DOCX text is extracted in your browser. Scanned PDFs need OCR before import.</p>
              </div>

              <div className="two-fields">
                <div className="field">
                  <label htmlFor="journal-style">Article structure</label>
                  <select id="journal-style" className="select-input" data-testid="select-journal-style" value={input.journalStyle} onChange={(event) => setField('journalStyle', event.target.value as ArticleGenerationInput['journalStyle'])}>
                    <option value="IMRaD">IMRaD</option>
                    <option value="Narrative review">Narrative review</option>
                    <option value="Case study">Case study</option>
                    <option value="Custom">Custom</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="discipline">Discipline</label>
                  <input id="discipline" className="text-input" data-testid="input-discipline" maxLength={200} value={input.discipline} onChange={(event) => setField('discipline', event.target.value)} placeholder="e.g. Public health" />
                </div>
              </div>
              <div className="field">
                <label htmlFor="journal-name">Target journal <span className="field-hint">Optional</span></label>
                <input id="journal-name" className="text-input" data-testid="input-journal-name" maxLength={300} value={input.journalName} onChange={(event) => setField('journalName', event.target.value)} placeholder="Name of journal or publication" />
              </div>
              <div className="field">
                <label htmlFor="target-pages">Target length <span className="field-hint">About 250 words per page</span></label>
                <div className="range-wrap">
                  <input id="target-pages" data-testid="input-target-pages" type="range" min={1} max={12} step={1} value={input.targetPages} onChange={(event) => setField('targetPages', Number(event.target.value))} aria-label="Target article length in pages" />
                  <span className="range-badge" data-testid="text-target-length">{input.targetPages} pages</span>
                </div>
                <p className="length-caption" data-testid="text-target-words">Approximately {targetWords.toLocaleString()} words · {input.targetPages} journal {input.targetPages === 1 ? 'page' : 'pages'}</p>
              </div>
              <div className="field">
                <label htmlFor="instructions">Notes for the editor <span className="field-hint">Optional</span></label>
                <textarea id="instructions" className="text-area" data-testid="input-instructions" rows={3} maxLength={2000} value={input.additionalInstructions} onChange={(event) => setField('additionalInstructions', event.target.value)} placeholder="Emphasis, audience, or details to preserve…" />
              </div>
              {generateArticle.isError && <div className="status-error" role="alert" data-testid="status-generation-error"><AlertCircle size={16} /><span>{errorText}</span></div>}
              <button className="generate-button" data-testid="button-generate" type="submit" disabled={generateArticle.isPending || input.sourceText.trim().length < 100}>
                {generateArticle.isPending ? <><LoaderCircle className="spin" size={16} />Preparing your draft…</> : <><Sparkles size={15} />Shape into an article</>}
              </button>
              <p className="source-hint">Your source text is sent to the AI service to create the draft. Remove sensitive details first. No citations or claims are intentionally added on your behalf.</p>
            </form>

            <div className="form-body" style={{ paddingTop: 0 }}>
              <div className="saved-section">
                <div className="saved-heading"><h3>Saved drafts</h3><span>{savedDrafts.length} {savedDrafts.length === 1 ? 'draft' : 'drafts'}</span></div>
                {savedDrafts.length === 0 ? (
                  <p className="saved-empty" data-testid="text-no-saved-drafts">Drafts you create are kept here, on this device.</p>
                ) : savedDrafts.map((item) => (
                  <div className={`saved-item ${item.id === activeId ? 'active' : ''}`} key={item.id} onClick={() => openDraft(item)} role="button" tabIndex={0} data-testid={`draft-saved-${item.id}`} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') openDraft(item); }}>
                    <div className="saved-item-copy">
                      <span className="saved-item-title">{item.draft.title || 'Untitled article'}</span>
                      <span className="saved-item-meta">{new Date(item.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · {wordsIn(item.draft.manuscript).toLocaleString()} words</span>
                    </div>
                    <button className="delete-draft" data-testid={`button-delete-draft-${item.id}`} aria-label={`Delete ${item.draft.title || 'untitled draft'}`} onClick={(event) => { event.stopPropagation(); removeDraft(item.id); }}><Trash2 size={14} /></button>
                  </div>
                ))}
                {activeDraft && <button className="quiet-action" style={{ width: '100%', justifyContent: 'center', marginTop: 8 }} data-testid="button-new-draft" type="button" onClick={createNew}><Plus size={13} />Start a new article</button>}
              </div>
              <p className="footnote">Drafts are saved only in this browser. For sensitive research, avoid using a shared device and export a copy when you’re ready.</p>
            </div>
          </section>

          <div className="right-column">
            <section className="panel draft-panel" aria-label="Article draft editor">
              <div className="panel-head">
                <div className="panel-title"><span className="step-number">02</span><span>Your working draft</span></div>
                {activeDraft && <div className="draft-head-actions">
                  <button className="quiet-action" data-testid="button-copy-draft" type="button" onClick={copyDraft}><Clipboard size={13} /><span>Copy</span></button>
                  <button className="quiet-action" data-testid="button-export-draft" type="button" onClick={exportDraft}><ArrowDownToLine size={13} /><span>Export .txt</span></button>
                </div>}
              </div>
              {activeDraft ? (
                <div className="draft-content" data-testid="section-draft-editor">
                  <div className="doc-overline"><span>MANUSCRIPT · EDITABLE</span><span className="saved-indicator" data-testid="status-local-save"><Check size={12} />Saved locally</span></div>
                  <textarea className="draft-title-input" aria-label="Article title" data-testid="input-draft-title" rows={2} value={activeDraft.title} onChange={(event) => updateDraft({ title: event.target.value })} />
                  <div className="draft-subhead"><span>{activeDraft.estimatedPages} estimated pages</span><span className="sep">/</span><span data-testid="text-manuscript-word-count">{manuscriptWords.toLocaleString()} manuscript words</span><span className="sep">/</span><span>{activeDraft.keywords.length} keywords</span></div>
                  <div className="doc-divider" />
                  <div className="doc-section-label">Abstract</div>
                  <textarea className="abstract-input" aria-label="Article abstract" data-testid="input-draft-abstract" value={activeDraft.abstract} onChange={(event) => updateDraft({ abstract: event.target.value })} rows={4} />
                  <div className="doc-divider" />
                  <div className="doc-section-label">Keywords</div>
                  <input className="text-input" aria-label="Keywords, comma separated" data-testid="input-draft-keywords" value={activeDraft.keywords.join(', ')} onChange={(event) => updateDraft({ keywords: event.target.value.split(',').map((word) => word.trim()).filter(Boolean) })} />
                  <div className="keyword-row" style={{ marginTop: 9 }}>{activeDraft.keywords.map((keyword, index) => <span className="keyword-chip" key={`${keyword}-${index}`}>{keyword}</span>)}</div>
                  <div className="doc-divider" />
                  <div className="doc-section-label">Manuscript</div>
                  <textarea className="manuscript-input" aria-label="Manuscript text" data-testid="input-draft-manuscript" value={activeDraft.manuscript} onChange={(event) => updateDraft({ manuscript: event.target.value })} />
                  {copyMessage && <div className="saved-indicator" role="status" data-testid="status-copy">{copyMessage}</div>}
                </div>
              ) : (
                <div className="draft-blank" data-testid="state-empty-draft">
                  <div className="blank-illustration"><FileText size={27} strokeWidth={1.35} /></div>
                  <h2>Your article takes shape here.</h2>
                  <p>Start with the source material and publication context. Your editable draft will appear here, ready for your review.</p>
                  <div className="blank-rule" />
                  <span className="eyebrow">No invented citations. Your research, faithfully reframed.</span>
                </div>
              )}
            </section>

            {activeDraft && activeDraft.editorialNotes.length > 0 && (
              <aside className="editorial-panel" data-testid="section-editorial-notes" aria-label="Editorial notes">
                <div className="editorial-top"><AlertCircle size={15} />Before you submit</div>
                <p>These are details worth reviewing against your original research before sharing or submitting this draft.</p>
                <ul>{activeDraft.editorialNotes.map((note, index) => <li key={`${note}-${index}`} data-testid={`text-editorial-note-${index}`}>{note}</li>)}</ul>
              </aside>
            )}
            {activeDraft && activeDraft.editorialNotes.length === 0 && (
              <aside className="editorial-panel" data-testid="section-editorial-notes" aria-label="Editorial notes">
                <div className="editorial-top"><Save size={15} />Editorial check</div>
                <p>Review all claims and citations against your source before submission. This draft is a starting point for your scholarly judgment.</p>
              </aside>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

function Router() {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}><Switch><Route path="/" component={AppWorkspace} /><Route component={NotFound} /></Switch></ErrorBoundary>;
}

function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><Router /></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>;
}

export default App;
