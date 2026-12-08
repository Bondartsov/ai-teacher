import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, useBeforeUnload, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import MDEditor from '@uiw/react-md-editor';
import {
  ArrowLeft,
  Check,
  Eye,
  Plus,
  RotateCcw,
  Save,
  Send,
  Trash2,
} from 'lucide-react';
import { ru } from '@/locales/ru';
import {
  adminCreateNode,
  adminDeleteNode,
  adminUpdateNode,
  errorMessage,
  isApiError,
} from '@/lib/api';
import { isRecord } from '@/lib/types';
import { Markdown } from '@/components/Markdown';
import type { NodeDetail, NodeInput, NodeStatus, Quiz } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { AdminError, AdminLoading, AdminPageHeader, AdminPanel, Field } from './AdminUI';
import { confirmLeaveDirty, setDirty } from './dirtyGuard';
import { ADMIN_KEYS, useAdminBranches, useAdminNodes } from './hooks';
import {
  clearNodeDraft,
  formatDraftTime,
  isDraftNewer,
  readNodeDraft,
  sameNodeInput,
  writeNodeDraft,
  type NodeDraft,
} from './nodeDraft';

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const NEW_NODE_KEY = '__new__';
const DRAFT_DEBOUNCE_MS = 600;

/** Показываем конкретные поля, которые сервер отверг (например quiz.0.answer). */
function validationIssues(error: unknown): string[] {
  if (!isApiError(error) || !isRecord(error.details) || !Array.isArray(error.details.issues)) return [];
  return error.details.issues
    .filter(isRecord)
    .map((issue) => `${String(issue.path ?? '?')}: ${String(issue.message ?? '')}`)
    .slice(0, 12);
}

function emptyNode(): NodeInput {
  return {
    id: '',
    branchId: '',
    title: '',
    summary: '',
    tier: 1,
    xp: 15,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'draft',
    sortOrder: 0,
    achievementId: null,
    contentMd: '',
    practiceMd: '',
    resourcesMd: '',
    quiz: [],
  };
}

function toInput(node: NodeDetail): NodeInput {
  return {
    id: node.id,
    branchId: node.branchId,
    title: node.title,
    summary: node.summary ?? '',
    tier: node.tier,
    xp: node.xp,
    requires: [...node.requires],
    requiredLevel: node.requiredLevel,
    positionX: node.positionX,
    positionY: node.positionY,
    status: node.status as NodeStatus,
    sortOrder: node.sortOrder,
    achievementId: node.achievementId,
    contentMd: node.contentMd,
    practiceMd: node.practiceMd,
    resourcesMd: node.resourcesMd,
    quiz: node.quiz.map((question) => ({ ...question })),
  };
}

type Tab = 'theory' | 'practice' | 'resources' | 'preview';

let questionSeq = 0;

/** ID уникален в рамках сессии: индекс нельзя использовать — после удаления он повторяется. */
function newQuestion(): Quiz {
  questionSeq += 1;
  return {
    id: `q-${Date.now()}-${questionSeq}`,
    type: 'single',
    q: '',
    options: ['', ''],
    answer: 0,
    hint: '',
  };
}

/** Редактор узла: метаданные, markdown, квиз и превью читателя. */
export function NodeEditor() {
  const { id: routeId } = useParams<{ id: string }>();
  const routeIsNew = !routeId || routeId === 'new';
  const [createdId, setCreatedId] = useState<string | null>(null);
  const isNew = routeIsNew && !createdId;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pushToast = useAppStore((state) => state.pushToast);
  const nodes = useAdminNodes();
  const branches = useAdminBranches();
  const [form, setForm] = useState<NodeInput>(emptyNode);
  const [initial, setInitial] = useState<NodeInput>(emptyNode);
  const [tab, setTab] = useState<Tab>('theory');
  const [error, setError] = useState<string | null>(null);
  const [storedDraft, setStoredDraft] = useState<NodeDraft | null>(null);
  const syncedKeyRef = useRef<string | null>(null);

  const existing = useMemo(
    () => (routeIsNew ? null : (nodes.data ?? []).find((node) => node.id === routeId) ?? null),
    [nodes.data, routeId, routeIsNew],
  );

  const editingId = existing?.id ?? createdId ?? (routeIsNew ? null : routeId);

  // Форма синхронизируется только при первом показе узла (смена id) или после
  // сохранения; рефетч списка сам по себе ввод не перезаписывает.
  useEffect(() => {
    if (!routeIsNew) {
      if (!existing || syncedKeyRef.current === existing.id) return;
      const next = toInput(existing);
      setForm(next);
      setInitial(next);
      setError(null);
      syncedKeyRef.current = existing.id;
      const draft = readNodeDraft(existing.id);
      if (draft && isDraftNewer(draft, existing.updatedAt) && !sameNodeInput(draft.data, next)) {
        setStoredDraft(draft);
      } else {
        if (draft) clearNodeDraft(existing.id);
        setStoredDraft(null);
      }
      return;
    }
    // Новый узел: пустая форма по умолчанию; после создания форму не сбрасываем.
    if (createdId || syncedKeyRef.current === NEW_NODE_KEY) return;
    if (!branches.data?.length) return;
    const blank = { ...emptyNode(), branchId: branches.data[0]!.id };
    setForm(blank);
    setInitial(blank);
    syncedKeyRef.current = NEW_NODE_KEY;
  }, [existing, routeIsNew, createdId, branches.data]);

  const dirty = useMemo(() => !sameNodeInput(form, initial), [form, initial]);

  // Глобальный флаг для навигации админки; при размонтировании снимаем.
  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty]);

  // Перезагрузка/закрытие вкладки: без этого SPA-навигация не спасает.
  const handleBeforeUnload = useCallback(
    (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = '';
    },
    [dirty],
  );
  useBeforeUnload(handleBeforeUnload);

  // Q2: черновик формы в sessionStorage, debounce ~600 мс. Только для узлов с id:
  // у нового узла ключ появляется после создания.
  useEffect(() => {
    if (!dirty || !editingId) return;
    const timer = window.setTimeout(() => writeNodeDraft(editingId, form), DRAFT_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [form, dirty, editingId]);

  const guardLeave = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!confirmLeaveDirty(ru.admin.nodes.unsavedLeave)) event.preventDefault();
  };

  const set = <K extends keyof NodeInput>(key: K, value: NodeInput[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    // Правка делает найденный черновик неактуальным: баннер — про прошлую сессию.
    setStoredDraft(null);
    setError(null);
  };

  const save = useMutation({
    mutationFn: (input: NodeInput) =>
      editingId ? adminUpdateNode(editingId, input) : adminCreateNode(input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ADMIN_KEYS.nodes });
      const previous = queryClient.getQueryData<NodeDetail[]>(ADMIN_KEYS.nodes);
      const optimistic: NodeDetail = {
        ...input,
        id: input.id ?? editingId ?? `temp-${Date.now()}`,
        sortOrder: existing?.sortOrder ?? 0,
        summary: input.summary,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        locked: false,
      };
      queryClient.setQueryData<NodeDetail[]>(ADMIN_KEYS.nodes, (old) => {
        const list = old ?? [];
        return list.some((node) => node.id === optimistic.id)
          ? list.map((node) => (node.id === optimistic.id ? optimistic : node))
          : [...list, optimistic];
      });
      return { previous };
    },
    onError: (mutationError, _input, context) => {
      if (context?.previous) queryClient.setQueryData(ADMIN_KEYS.nodes, context.previous);
      const issues = validationIssues(mutationError);
      setError([errorMessage(mutationError), ...issues].join(' · '));
      pushToast({
        title: ru.toasts.adminError,
        description: issues.length > 0 ? issues.join('; ') : errorMessage(mutationError),
        tone: 'error',
      });
    },
    onSuccess: (saved) => {
      // Остаёмся на странице редактирования: форма и снимок = ответ сервера.
      const savedInput = toInput(saved);
      setForm(savedInput);
      setInitial(savedInput);
      setStoredDraft(null);
      syncedKeyRef.current = saved.id;
      if (isNew) setCreatedId(saved.id);
      clearNodeDraft(saved.id);
      setDirty(false);
      pushToast({ title: ru.common.saved, tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.nodes });
    },
  });

  const remove = useMutation({
    mutationFn: () => adminDeleteNode(editingId ?? ''),
    onSuccess: () => {
      pushToast({ title: ru.toasts.adminDeleted, tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
      navigate('/admin/nodes');
    },
    onError: (mutationError) => {
      pushToast({ title: ru.toasts.adminError, description: errorMessage(mutationError), tone: 'error' });
    },
  });

  const submit = (status: NodeStatus) => {
    const title = form.title.trim();
    const nodeId = (form.id ?? '').trim();
    if (!title) {
      setError(ru.common.required);
      return;
    }
    if (isNew && !ID_PATTERN.test(nodeId)) {
      setError(ru.admin.branches.idHint);
      return;
    }
    if (!form.branchId) {
      setError(ru.common.required);
      return;
    }
    save.mutate({ ...form, title, id: isNew ? nodeId : editingId ?? nodeId, status });
  };

  /** «Сохранить изменения»: текст сохраняется, текущий статус формы не меняется. */
  const saveChanges = () => submit(form.status);

  /** «Опубликовать»: явная публикация, подтверждение остаётся. */
  const publish = () => {
    if (window.confirm(ru.admin.nodes.publishConfirm)) submit('published');
  };

  /** «Сохранить черновик»: уже опубликованный узел сначала спрашивает о скрытии из выдачи. */
  const saveDraft = () => {
    if (initial.status === 'published' && !window.confirm(ru.admin.nodes.unpublishConfirm)) return;
    submit('draft');
  };

  /** «Откатить изменения»: явная синхронизация формы со снимком. */
  const rollback = () => {
    setForm(initial);
    setError(null);
    setStoredDraft(null);
    if (editingId) clearNodeDraft(editingId);
  };

  const restoreDraft = () => {
    if (!storedDraft) return;
    setForm(storedDraft.data);
    setStoredDraft(null);
    setError(null);
  };

  const discardDraft = () => {
    if (editingId) clearNodeDraft(editingId);
    setStoredDraft(null);
  };

  const updateQuestion = (index: number, patch: Partial<Quiz>) => {
    setStoredDraft(null);
    setForm((current) => ({
      ...current,
      quiz: current.quiz.map((question, position) => (position === index ? { ...question, ...patch } : question)),
    }));
  };

  /** Список вариантов/пунктов: ответы хранятся индексами, поэтому при правке списка пересчитываем индексы. */
  const setAnswerRows = (index: number, key: 'options' | 'items', rows: string[]) => {
    setStoredDraft(null);
    setForm((current) => ({
      ...current,
      quiz: current.quiz.map((question, position) => {
        if (position !== index) return question;
        const answer = Array.isArray(question.answer) ? [...question.answer] : [];
        if (key === 'items') return { ...question, items: rows, answer: answer.filter((value) => value < rows.length) };
        return {
          ...question,
          options: rows,
          answer: question.type === 'single'
            ? typeof question.answer === 'number' && question.answer < rows.length ? question.answer : 0
            : answer.filter((value) => value < rows.length),
        };
      }),
    }));
  };

  const toggleAnswer = (index: number, optionIndex: number) => {
    setStoredDraft(null);
    setForm((current) => ({
      ...current,
      quiz: current.quiz.map((question, position) => {
        if (position !== index) return question;
        if (question.type === 'single') return { ...question, answer: optionIndex };
        const currentAnswer = Array.isArray(question.answer) ? question.answer : [];
        return {
          ...question,
          answer: currentAnswer.includes(optionIndex)
            ? currentAnswer.filter((value) => value !== optionIndex)
            : [...currentAnswer, optionIndex].sort((a, b) => a - b),
        };
      }),
    }));
  };

  if (!routeIsNew && !existing && nodes.isLoading) return <AdminLoading />;
  if (!routeIsNew && nodes.isError) return <AdminError error={nodes.error} onRetry={() => void nodes.refetch()} />;
  if (!routeIsNew && !existing && !nodes.isLoading) {
    return (
      <div>
        <AdminPageHeader title={ru.admin.nodes.edit} />
        <AdminPanel>
          <p className="text-sm text-muted">{ru.errors.notFound}</p>
          <Link to="/admin/nodes" className="btn btn-sm mt-4" onClick={guardLeave}>{ru.common.back}</Link>
        </AdminPanel>
      </div>
    );
  }

  return (
    <div>
      <AdminPageHeader
        title={isNew ? ru.admin.nodes.create : ru.admin.nodes.edit}
        lead={ru.admin.nodes.lead}
        actions={
          <>
            <Link to="/admin/nodes" className="btn btn-ghost btn-sm" onClick={guardLeave}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.common.back}
            </Link>
            {!isNew ? (
              <button
                type="button"
                className="btn btn-sm border-bad/30 text-bad"
                onClick={() => {
                  if (window.confirm(ru.admin.nodes.deleteConfirm(form.title))) remove.mutate();
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.common.delete}
              </button>
            ) : null}
          </>
        }
      />

      {error ? (
        <p className="mb-4 rounded-xl border border-bad/30 bg-bad/8 px-4 py-2.5 text-xs text-bad" role="alert">
          {error}
        </p>
      ) : null}

      {storedDraft ? (
        <div
          className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-warn/30 bg-warn/8 px-4 py-2.5 text-xs text-warn"
          role="status"
        >
          <p className="min-w-0 flex-1">{ru.admin.nodes.draftFound(formatDraftTime(storedDraft.savedAt))}</p>
          <button type="button" className="btn btn-sm border-warn/30 text-warn" onClick={restoreDraft}>
            {ru.admin.nodes.draftRestore}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={discardDraft}>
            {ru.admin.nodes.draftDiscard}
          </button>
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <AdminPanel>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={ru.common.id} required={isNew} htmlFor="node-id">
              <input
                id="node-id"
                className="input"
                value={form.id ?? ''}
                disabled={!isNew}
                onChange={(event) => set('id', event.target.value)}
              />
            </Field>
            <Field label={ru.common.title} required htmlFor="node-title">
              <input id="node-title" className="input" value={form.title} onChange={(event) => set('title', event.target.value)} />
            </Field>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label={ru.admin.nodes.filterBranch} htmlFor="node-branch">
              <select
                id="node-branch"
                className="input"
                value={form.branchId}
                onChange={(event) => set('branchId', event.target.value)}
              >
                <option value="">—</option>
                {(branches.data ?? []).map((branch) => (
                  <option key={branch.id} value={branch.id}>{branch.title}</option>
                ))}
              </select>
            </Field>
            <Field label={ru.common.status} htmlFor="node-status">
              <select
                id="node-status"
                className="input"
                value={form.status}
                onChange={(event) => set('status', event.target.value as NodeStatus)}
              >
                <option value="draft">{ru.status.draft}</option>
                <option value="published">{ru.status.published}</option>
                <option value="soon">{ru.status.soon}</option>
              </select>
            </Field>
          </div>

          <div className="mt-3 field">
            <label className="label" htmlFor="node-summary">{ru.admin.nodes.summary}</label>
            <textarea
              id="node-summary"
              className="input min-h-[72px] py-2"
              value={form.summary}
              onChange={(event) => set('summary', event.target.value)}
            />
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label={ru.admin.nodes.tier} htmlFor="node-tier">
              <input id="node-tier" type="number" min={1} className="input" value={form.tier} onChange={(event) => set('tier', Number(event.target.value))} />
            </Field>
            <Field label={ru.admin.nodes.xp} htmlFor="node-xp">
              <input id="node-xp" type="number" min={1} className="input" value={form.xp} onChange={(event) => set('xp', Number(event.target.value))} />
            </Field>
            <Field label={ru.admin.nodes.requiredLevel} htmlFor="node-level">
              <input id="node-level" type="number" min={1} className="input" value={form.requiredLevel} onChange={(event) => set('requiredLevel', Number(event.target.value))} />
            </Field>
            <Field label={ru.admin.nodes.achievement} htmlFor="node-achievement">
              <input id="node-achievement" className="input" value={form.achievementId ?? ''} onChange={(event) => set('achievementId', event.target.value || null)} />
            </Field>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3">
            <Field label={ru.admin.nodes.x} htmlFor="node-x">
              <input id="node-x" type="number" className="input" value={form.positionX} onChange={(event) => set('positionX', Number(event.target.value))} />
            </Field>
            <Field label={ru.admin.nodes.y} htmlFor="node-y">
              <input id="node-y" type="number" className="input" value={form.positionY} onChange={(event) => set('positionY', Number(event.target.value))} />
            </Field>
          </div>

          <div className="mt-3 field">
            <label className="label" htmlFor="node-requires">{ru.admin.nodes.requires}</label>
            <select
              id="node-requires"
              className="input min-h-[110px] py-2"
              multiple
              value={form.requires}
              onChange={(event) => set('requires', Array.from(event.target.selectedOptions, (option) => option.value))}
            >
              {(nodes.data ?? [])
                .filter((node) => node.id !== form.id)
                .map((node) => (
                  <option key={node.id} value={node.id}>{node.title} · {node.id}</option>
                ))}
            </select>
            <p className="mt-1 text-[11px] leading-4 text-faint">{ru.admin.nodes.requiresHint}</p>
          </div>

          <p className="mt-3 text-[11px] leading-4 text-faint">{ru.admin.nodes.dragStub}</p>
        </AdminPanel>

        <div className="space-y-4">
          <AdminPanel>
            <div className="flex flex-wrap gap-1" role="tablist" aria-label={ru.admin.nodes.title}>
              {([
                ['theory', ru.admin.nodes.tabTheory],
                ['practice', ru.admin.nodes.tabPractice],
                ['resources', ru.admin.nodes.tabResources],
                ['preview', ru.common.preview],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={`rounded-lg px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-wider transition-colors ${
                    tab === key ? 'bg-brass/12 text-brass' : 'text-muted hover:text-parchment'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="mt-4" data-color-mode="dark">
              {tab === 'preview' ? (
                <div className="max-h-[560px] overflow-y-auto pr-2">
                  <Markdown source={form.contentMd} emptyText={ru.admin.nodes.quizEmpty} />
                  <Markdown source={form.practiceMd} />
                  <Markdown source={form.resourcesMd} />
                  <p className="mt-3 text-[11px] text-faint">{ru.admin.nodes.previewNote}</p>
                </div>
              ) : (
                <MDEditor
                  value={tab === 'theory' ? form.contentMd : tab === 'practice' ? form.practiceMd : form.resourcesMd}
                  onChange={(value) => {
                    const next = value ?? '';
                    if (tab === 'theory') set('contentMd', next);
                    else if (tab === 'practice') set('practiceMd', next);
                    else set('resourcesMd', next);
                  }}
                  height={480}
                  preview="edit"
                />
              )}
            </div>
          </AdminPanel>

          <AdminPanel>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg text-parchment">{ru.admin.nodes.quiz}</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => set('quiz', [...form.quiz, newQuestion()])}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.admin.nodes.quizAdd}
              </button>
            </div>

            {form.quiz.length === 0 ? (
              <p className="mt-3 text-xs text-faint">{ru.admin.nodes.quizEmpty}</p>
            ) : (
              <div className="mt-4 space-y-4">
                {form.quiz.map((question, index) => (
                  <div key={question.id} className="rounded-xl border border-[color:var(--line)] bg-ink-900/40 p-3">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-brass">Q{index + 1}</span>
                      <select
                        className="input h-8 flex-1 py-0 text-xs"
                        value={question.type}
                        onChange={(event) => {
                          const type = event.target.value as Quiz['type'];
                          updateQuestion(index, {
                            type,
                            options: type === 'checklist' ? undefined : question.options?.length ? question.options : ['', ''],
                            items: type === 'checklist' ? question.items?.length ? question.items : [''] : undefined,
                            answer: type === 'single' ? 0 : [],
                          });
                        }}
                        aria-label={ru.admin.nodes.quizType}
                      >
                        <option value="single">single</option>
                        <option value="multi">multi</option>
                        <option value="checklist">checklist</option>
                      </select>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => set('quiz', form.quiz.filter((_, position) => position !== index))}
                        aria-label={`${ru.common.remove} Q${index + 1}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="mt-2 field">
                      <label className="label" htmlFor={`quiz-q-${index}`}>{ru.admin.nodes.quizQuestion}</label>
                      <input
                        id={`quiz-q-${index}`}
                        className="input"
                        value={question.q}
                        onChange={(event) => updateQuestion(index, { q: event.target.value })}
                      />
                    </div>

                    {(() => {
                      const isChecklist = question.type === 'checklist';
                      const key = isChecklist ? 'items' : 'options';
                      const rows = isChecklist ? (question.items ?? []) : (question.options ?? []);
                      const answers = question.type === 'single'
                        ? [typeof question.answer === 'number' ? question.answer : 0]
                        : Array.isArray(question.answer) ? question.answer : [];
                      return (
                        <div className="mt-3">
                          <span className="label">{isChecklist ? ru.admin.nodes.quizItems : ru.admin.nodes.quizOptions}</span>
                          <p className="mb-2 text-[11px] leading-4 text-faint">{ru.admin.nodes.quizAnswerHint}</p>
                          <div className="space-y-1.5">
                            {rows.map((row, rowIndex) => (
                              <div key={`${key}-${index}-${rowIndex}`} className="quiz-answer-row flex items-center gap-2">
                                <span className="w-5 shrink-0 text-right font-mono text-[10px] text-faint">{rowIndex + 1}</span>
                                <input
                                  className="input h-9 min-w-0 flex-1 py-0 text-xs"
                                  value={row}
                                  onChange={(event) => setAnswerRows(index, key, rows.map((value, position) => (position === rowIndex ? event.target.value : value)))}
                                  aria-label={`${ru.admin.nodes.answer} ${rowIndex + 1}`}
                                />
                                <label className="flex shrink-0 items-center gap-1 text-[11px] text-muted">
                                  <input
                                    type={question.type === 'single' ? 'radio' : 'checkbox'}
                                    name={question.type === 'single' ? `quiz-answer-${index}` : undefined}
                                    checked={answers.includes(rowIndex)}
                                    onChange={() => toggleAnswer(index, rowIndex)}
                                    aria-label={`${ru.admin.nodes.markCorrect} ${rowIndex + 1}`}
                                  />
                                  {ru.admin.nodes.correct}
                                </label>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => setAnswerRows(index, key, rows.filter((_, position) => position !== rowIndex))}
                                  aria-label={`${ru.admin.nodes.removeAnswer} ${rowIndex + 1}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            ))}
                          </div>
                          <button type="button" className="btn btn-sm mt-2" onClick={() => setAnswerRows(index, key, [...rows, ''])}>
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            {ru.admin.nodes.addAnswer}
                          </button>
                        </div>
                      );
                    })()}

                    <div className="mt-2 field">
                      <label className="label" htmlFor={`quiz-h-${index}`}>{ru.admin.nodes.quizHint}</label>
                      <input
                        id={`quiz-h-${index}`}
                        className="input"
                        value={question.hint ?? ''}
                        onChange={(event) => updateQuestion(index, { hint: event.target.value })}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </AdminPanel>

          <AdminPanel>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary btn-sm" disabled={save.isPending} onClick={saveChanges}>
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.admin.nodes.saveChanges}
              </button>
              <button type="button" className="btn btn-sm" disabled={save.isPending} onClick={saveDraft}>
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.admin.nodes.saveDraft}
              </button>
              <button type="button" className="btn btn-sm" disabled={save.isPending} onClick={publish}>
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.admin.nodes.publish}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={!dirty || save.isPending}
                onClick={rollback}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.admin.nodes.rollback}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setTab('preview');
                  pushToast({ title: ru.admin.nodes.preview, tone: 'info' });
                }}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.common.preview}
              </button>
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-[11px] text-faint">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.admin.nodes.validateBeforePublish}
            </p>
          </AdminPanel>
        </div>
      </div>
    </div>
  );
}
