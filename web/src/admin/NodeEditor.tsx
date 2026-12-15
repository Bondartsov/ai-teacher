import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type MouseEvent,
} from 'react';
import { Link, useBeforeUnload, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import MDEditor, { divider, fullscreen } from '@uiw/react-md-editor';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Copy,
  Eye,
  GripVertical,
  History,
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
  adminPatchNode,
  clearNodeCache,
  errorMessage,
  isApiError,
} from '@/lib/api';
import { isRecord } from '@/lib/types';
import {
  QUIZ_EXPLANATION_MAX,
  QUIZ_HINT_MAX,
  QUIZ_MAX_OPTIONS,
  QUIZ_MAX_QUESTIONS,
  QUIZ_OPTION_MAX,
  QUIZ_Q_MAX,
  type NodeDetail,
  type NodeInput,
  type NodeStatus,
} from '@/lib/types';
import { Markdown } from '@/components/Markdown';
import { useAppStore } from '@/store/useAppStore';
import { RevisionsPanel } from './RevisionsPanel';
import { AdminError, AdminLoading, AdminPageHeader, AdminPanel, Field } from './AdminUI';
import { confirmLeaveDirty, setDirty } from './dirtyGuard';
import { ADMIN_KEYS, useAdminBranches, useAdminNodes } from './hooks';
import {
  changedNodeFieldNames,
  changedNodeFields,
  clearNodeDraft,
  formatDraftTime,
  isDraftNewer,
  readNodeDraft,
  sameNodeInput,
  writeNodeDraft,
  type NodeDraft,
} from './nodeDraft';
import {
  addDraftRow,
  changeDraftType,
  draftsFromQuiz,
  duplicateDraft,
  duplicateDraftRow,
  findQuizLimitIssue,
  moveDraft,
  moveDraftRow,
  newDraft,
  quizFromDrafts,
  removeDraftRow,
  rowLimit,
  stepDraft,
  stepDraftRow,
  toggleDraftRow,
  updateDraftRow,
  type QuizDraft,
  type QuizLimitIssue,
  type QuizType,
} from './quizDraft';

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
    version: node.version,
  };
}

type Tab = 'theory' | 'practice' | 'resources' | 'preview';

/**
 * Тулбар MDEditor без встроенного превью: служебные команды тулбара умеют
 * переключать внутренний рендерер @uiw, отличный от приложного. Единственное
 * превью — вкладка с `<Markdown>`, поэтому оставляем только разделитель и
 * полноэкранный режим.
 */
const MD_EXTRA_COMMANDS = [divider, fullscreen];

let quizSeq = 0;

/** Уникальный id вопроса/строки в рамках сессии; в серверный контракт не попадает. */
function nextQuizId(prefix: 'q' | 'r'): string {
  quizSeq += 1;
  return `${prefix}-${Date.now()}-${quizSeq}`;
}

/** Локализованное сообщение о первом превышении лимитов квиза. */
function quizLimitMessage(issue: QuizLimitIssue): string {
  const question = issue.index + 1;
  switch (issue.code) {
    case 'questions':
      return ru.admin.nodes.quizLimitQuestions(QUIZ_MAX_QUESTIONS);
    case 'question':
      return ru.admin.nodes.quizLimitQuestion(question, QUIZ_Q_MAX);
    case 'rows':
      return ru.admin.nodes.quizLimitRows(question, QUIZ_MAX_OPTIONS);
    case 'option':
      return ru.admin.nodes.quizLimitRowText(question, QUIZ_OPTION_MAX);
    case 'hint':
      return ru.admin.nodes.quizLimitHint(question, QUIZ_HINT_MAX);
    case 'explanation':
      return ru.admin.nodes.quizLimitExplanation(question, QUIZ_EXPLANATION_MAX);
  }
}

/** Textarea с авто-высотой: длинный текст не прячется в одну строку. */
function AutoTextarea({
  id,
  value,
  onChange,
  ariaLabel,
  className = 'input',
  maxHeight = 160,
}: {
  id?: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  ariaLabel?: string;
  className?: string;
  maxHeight?: number;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const resize = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, maxHeight)}px`;
  }, [maxHeight]);
  useLayoutEffect(resize, [resize, value]);
  return (
    <textarea
      ref={ref}
      id={id}
      className={`${className} resize-none overflow-y-auto`}
      rows={1}
      value={value}
      onChange={onChange}
      aria-label={ariaLabel}
    />
  );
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
  const [quizDrafts, setQuizDrafts] = useState<QuizDraft[]>([]);
  const [tab, setTab] = useState<Tab>('theory');
  const [showRevisions, setShowRevisions] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ version: number; updatedAt: string | null } | null>(null);
  const [storedDraft, setStoredDraft] = useState<NodeDraft | null>(null);
  const [questionDrag, setQuestionDrag] = useState<string | null>(null);
  const [questionDrop, setQuestionDrop] = useState<{ id: string; after: boolean } | null>(null);
  const [rowDrag, setRowDrag] = useState<{ questionId: string; rowId: string } | null>(null);
  const [rowDrop, setRowDrop] = useState<{ questionId: string; rowId: string; after: boolean } | null>(null);
  const syncedKeyRef = useRef<string | null>(null);
  /** Последний ответ сервера: снимок для no-op сохранения после создания. */
  const lastSavedRef = useRef<NodeDetail | null>(null);

  const existing = useMemo(() => {
    if (routeIsNew) return null;
    const found = (nodes.data ?? []).find((node) => node.id === routeId) ?? null;
    if (found) return found;
    // Сразу после создания список мог ещё не перечитаться — держим последний
    // ответ сервера, чтобы переход на /admin/nodes/:id не показал «Не найдено».
    if (lastSavedRef.current && lastSavedRef.current.id === routeId) return lastSavedRef.current;
    return null;
  }, [nodes.data, routeId, routeIsNew]);

  const editingId = existing?.id ?? createdId ?? (routeIsNew ? null : routeId);

  // Форма синхронизируется только при первом показе узла (смена id) или после
  // сохранения; рефетч списка сам по себе ввод не перезаписывает.
  useEffect(() => {
    if (!routeIsNew) {
      if (!existing || syncedKeyRef.current === existing.id) return;
      const next = toInput(existing);
      setForm(next);
      setInitial(next);
      setQuizDrafts(draftsFromQuiz(next.quiz, () => nextQuizId('r')));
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
    setQuizDrafts([]);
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

  /** Единая точка правки квиза: черновики строк и серверный `form.quiz` меняются вместе. */
  const applyQuiz = (next: QuizDraft[]) => {
    setQuizDrafts(next);
    setForm((current) => ({ ...current, quiz: quizFromDrafts(next) }));
    setStoredDraft(null);
    setError(null);
  };

  const updateQuizDraft = (index: number, update: (draft: QuizDraft) => QuizDraft) => {
    applyQuiz(quizDrafts.map((draft, position) => (position === index ? update(draft) : draft)));
  };

  const limitIssue = useMemo(() => findQuizLimitIssue(quizDrafts), [quizDrafts]);
  const limitText = limitIssue ? quizLimitMessage(limitIssue) : null;

  // DnD вопросов и вариантов: тот же нативный паттерн, что в NodesAdmin
  // (dragStart → dragOver с вычислением «до/после» → drop → dragEnd).
  const handleQuestionDragStart = (event: DragEvent<HTMLElement>, id: string) => {
    setQuestionDrag(id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  };

  const handleQuestionDragOver = (event: DragEvent<HTMLDivElement>, targetId: string) => {
    if (!questionDrag || questionDrag === targetId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientY >= rect.top + rect.height / 2;
    setQuestionDrop((current) =>
      current?.id === targetId && current.after === after ? current : { id: targetId, after },
    );
  };

  const handleQuestionDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (questionDrag && questionDrop) {
      applyQuiz(moveDraft(quizDrafts, questionDrag, questionDrop.id, questionDrop.after));
    }
    setQuestionDrag(null);
    setQuestionDrop(null);
  };

  const handleQuestionDragEnd = () => {
    setQuestionDrag(null);
    setQuestionDrop(null);
  };

  const handleRowDragStart = (event: DragEvent<HTMLElement>, questionId: string, rowId: string) => {
    setRowDrag({ questionId, rowId });
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', rowId);
  };

  const handleRowDragOver = (
    event: DragEvent<HTMLDivElement>,
    questionId: string,
    rowId: string,
  ) => {
    if (!rowDrag || rowDrag.questionId !== questionId || rowDrag.rowId === rowId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientY >= rect.top + rect.height / 2;
    setRowDrop((current) =>
      current?.questionId === questionId && current.rowId === rowId && current.after === after
        ? current
        : { questionId, rowId, after },
    );
  };

  const handleRowDrop = (event: DragEvent<HTMLDivElement>, questionIndex: number) => {
    // Перетаскивается вопрос — не перехватываем drop, пусть сработает карточка.
    if (!rowDrag) return;
    event.preventDefault();
    event.stopPropagation();
    if (rowDrop && rowDrag.questionId === rowDrop.questionId) {
      updateQuizDraft(questionIndex, (draft) =>
        moveDraftRow(draft, rowDrag.rowId, rowDrop.rowId, rowDrop.after),
      );
    }
    setRowDrag(null);
    setRowDrop(null);
  };

  const handleRowDragEnd = () => {
    setRowDrag(null);
    setRowDrop(null);
  };

  /** Общий обработчик успешного сохранения/отката: форма = ответ сервера. */
  const applySaved = (saved: NodeDetail) => {
    lastSavedRef.current = saved;
    const savedInput = toInput(saved);
    setForm(savedInput);
    setInitial(savedInput);
    setQuizDrafts(draftsFromQuiz(savedInput.quiz, () => nextQuizId('r')));
    setStoredDraft(null);
    setConflict(null);
    setError(null);
    syncedKeyRef.current = saved.id;
    if (isNew) {
      setCreatedId(saved.id);
      navigate(`/admin/nodes/${encodeURIComponent(saved.id)}`, { replace: true });
    }
    clearNodeDraft(saved.id);
    setDirty(false);
    pushToast({ title: ru.common.saved, tone: 'success' });
    // Q7: обновляем и кэш React Query страницы узла, и ETag-кэш api.getNode.
    clearNodeCache(saved.id);
    void queryClient.invalidateQueries({ queryKey: ['node', editingId] });
    void queryClient.invalidateQueries({ queryKey: ['node', saved.id] });
    void queryClient.invalidateQueries({ queryKey: ['admin'] });
    void queryClient.invalidateQueries({ queryKey: ['tree'] });
  };

  const save = useMutation({
    mutationFn: async (input: NodeInput) => {
      if (!editingId) return adminCreateNode(input);
      const expectedVersion = input.version ?? initial.version ?? existing?.version ?? 1;
      // PATCH отправляет только реально изменённые поля: чужие правки в
      // незатронутых полях не перетираются даже при совпавшей версии.
      const patch = changedNodeFields(initial, input);
      if (!patch) {
        const snapshot = lastSavedRef.current ?? existing;
        if (snapshot) return snapshot;
        return adminPatchNode(editingId, { title: input.title }, expectedVersion);
      }
      return adminPatchNode(editingId, patch, expectedVersion);
    },
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ADMIN_KEYS.nodes });
      setConflict(null);
      const previous = queryClient.getQueryData<NodeDetail[]>(ADMIN_KEYS.nodes);
      const optimistic: NodeDetail = {
        ...input,
        id: input.id ?? editingId ?? `temp-${Date.now()}`,
        sortOrder: input.sortOrder ?? existing?.sortOrder ?? 0,
        summary: input.summary,
        version: editingId ? (input.version ?? existing?.version ?? 1) + 1 : 1,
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
      // 409: запись изменена другим редактором. Никакой автоперезаписи —
      // показываем версию/время и ждём явного «Перезагрузить».
      if (isApiError(mutationError) && mutationError.code === 'VERSION_CONFLICT') {
        const details = isRecord(mutationError.details) ? mutationError.details : {};
        setConflict({
          version: typeof details.version === 'number' ? details.version : 0,
          updatedAt: typeof details.updatedAt === 'string' ? details.updatedAt : null,
        });
        setError(null);
        return;
      }
      const issues = validationIssues(mutationError);
      setError([errorMessage(mutationError), ...issues].join(' · '));
      pushToast({
        title: ru.toasts.adminError,
        description: issues.length > 0 ? issues.join('; ') : errorMessage(mutationError),
        tone: 'error',
      });
    },
    onSuccess: applySaved,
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
    if (limitText) {
      // Превышение лимитов блокирует сохранение: сервер всё равно отклонит.
      setError(limitText);
      return;
    }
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
    const nextSortOrder = isNew
      ? (nodes.data ?? [])
          .filter((node) => node.branchId === form.branchId)
          .reduce((max, node) => Math.max(max, node.sortOrder), -1) + 1
      : form.sortOrder;
    save.mutate({
      ...form,
      title,
      id: isNew ? nodeId : editingId ?? nodeId,
      status,
      sortOrder: nextSortOrder,
    });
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
    setQuizDrafts(draftsFromQuiz(initial.quiz, () => nextQuizId('r')));
    setError(null);
    setStoredDraft(null);
    if (editingId) clearNodeDraft(editingId);
  };

  const restoreDraft = () => {
    if (!storedDraft) return;
    setForm(storedDraft.data);
    setQuizDrafts(draftsFromQuiz(storedDraft.data.quiz, () => nextQuizId('r')));
    setStoredDraft(null);
    setError(null);
  };

  const discardDraft = () => {
    if (editingId) clearNodeDraft(editingId);
    setStoredDraft(null);
  };

  /**
   * «Перезагрузить» после конфликта версий: только по явному подтверждению,
   * потому что локальный ввод будет потерян. Автоперезаписи нет.
   */
  const reloadAfterConflict = async () => {
    if (!window.confirm(ru.admin.nodes.conflictReloadConfirm)) return;
    try {
      const result = await nodes.refetch();
      const fresh = (result.data ?? []).find((node) => node.id === editingId);
      if (!fresh) {
        setError(ru.errors.notFound);
        return;
      }
      const next = toInput(fresh);
      lastSavedRef.current = fresh;
      clearNodeCache(fresh.id);
      setForm(next);
      setInitial(next);
      setQuizDrafts(draftsFromQuiz(next.quiz, () => nextQuizId('r')));
      syncedKeyRef.current = fresh.id;
      setStoredDraft(null);
      setConflict(null);
      setError(null);
      if (editingId) clearNodeDraft(editingId);
      pushToast({ title: ru.admin.nodes.conflictReloaded, tone: 'success' });
    } catch (reloadError) {
      setError(errorMessage(reloadError));
    }
  };

  /** Поля, которые пользователь изменил локально и потеряет при перезагрузке. */
  const conflictFields = useMemo(
    () => (conflict ? changedNodeFieldNames(initial, form) : []),
    [conflict, initial, form],
  );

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

      {conflict ? (
        <div
          className="mb-4 rounded-xl border border-warn/30 bg-warn/8 px-4 py-3 text-xs text-warn"
          role="alert"
        >
          <p className="font-semibold">{ru.admin.nodes.conflictTitle}</p>
          <p className="mt-1">
            {ru.admin.nodes.conflictUpdated(
              conflict.version,
              conflict.updatedAt ? formatDraftTime(conflict.updatedAt) : '—',
            )}
          </p>
          <p className="mt-1">
            {conflictFields.length > 0
              ? ru.admin.nodes.conflictFields(conflictFields.join(', '))
              : ru.admin.nodes.conflictNoChanges}
          </p>
          <button
            type="button"
            className="btn btn-sm mt-2 border-warn/30 text-warn"
            onClick={() => void reloadAfterConflict()}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.admin.nodes.conflictReload}
          </button>
        </div>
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
            <p className="text-[11px] leading-4 text-faint">{ru.admin.nodes.plainTextHint}</p>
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

            <div className="mt-4">
              {tab === 'preview' ? (
                // Превью — только общий `<Markdown>`: тот же рендерер и санитизация,
                // что на публичной странице (без max-height и тёмной темы редактора).
                <div className="space-y-4">
                  <Markdown source={form.contentMd} emptyText={ru.node.emptyContent} />
                  <Markdown source={form.practiceMd} />
                  <Markdown source={form.resourcesMd} />
                  <p className="mt-3 text-[11px] text-faint">{ru.admin.nodes.previewNote}</p>
                </div>
              ) : (
                <div data-color-mode="dark">
                  <MDEditor
                    value={tab === 'theory' ? form.contentMd : tab === 'practice' ? form.practiceMd : form.resourcesMd}
                    onChange={(value) => {
                      const next = value ?? '';
                      if (tab === 'theory') set('contentMd', next);
                      else if (tab === 'practice') set('practiceMd', next);
                      else set('resourcesMd', next);
                    }}
                    height={480}
                    // 'edit' — только редактор; встроенное превью @uiw не рендерится.
                    preview="edit"
                    extraCommands={MD_EXTRA_COMMANDS}
                  />
                </div>
              )}
              {tab === 'practice' ? (
                <p className="mt-2 text-[11px] leading-4 text-faint">
                  {ru.admin.nodes.practiceChecklistHint}
                </p>
              ) : null}
            </div>
          </AdminPanel>

          <AdminPanel>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-lg text-parchment">{ru.admin.nodes.quiz}</h2>
                <p className="mt-1 text-[11px] leading-4 text-faint">{ru.admin.nodes.quizLimitsHint}</p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`font-mono text-[10px] ${
                    quizDrafts.length > QUIZ_MAX_QUESTIONS ? 'text-bad' : 'text-faint'
                  }`}
                >
                  {quizDrafts.length}/{QUIZ_MAX_QUESTIONS}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={quizDrafts.length >= QUIZ_MAX_QUESTIONS}
                  onClick={() => applyQuiz([...quizDrafts, newDraft(nextQuizId('q'), () => nextQuizId('r'))])}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {ru.admin.nodes.quizAdd}
                </button>
              </div>
            </div>

            {limitText ? (
              <p
                className="mt-2 rounded-lg border border-bad/30 bg-bad/8 px-3 py-2 text-[11px] text-bad"
                role="alert"
              >
                {limitText}
              </p>
            ) : null}

            {quizDrafts.length === 0 ? (
              <p className="mt-3 text-xs text-faint">{ru.admin.nodes.quizEmpty}</p>
            ) : (
              <div className="mt-4 space-y-4">
                {quizDrafts.map((draft, index) => {
                  const qOver = draft.q.length > QUIZ_Q_MAX;
                  const hintOver = draft.hint.length > QUIZ_HINT_MAX;
                  const explanationOver = draft.explanation.length > QUIZ_EXPLANATION_MAX;
                  const maxRows = rowLimit(draft.type);
                  return (
                    <div
                      key={draft.id}
                      className={`rounded-xl border bg-ink-900/40 p-3 ${
                        questionDrop?.id === draft.id
                          ? 'border-brass/50 ring-1 ring-brass/30'
                          : 'border-[color:var(--line)]'
                      }`}
                      onDragOver={(event) => handleQuestionDragOver(event, draft.id)}
                      onDrop={handleQuestionDrop}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="cursor-grab text-faint"
                          draggable
                          data-drag-question={draft.id}
                          aria-label={`${ru.admin.nodes.dragQuestion} Q${index + 1}`}
                          title={ru.admin.nodes.dragQuestion}
                          onDragStart={(event) => handleQuestionDragStart(event, draft.id)}
                          onDragEnd={handleQuestionDragEnd}
                        >
                          <GripVertical className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <span className="font-mono text-[10px] uppercase tracking-wider text-brass">
                          Q{index + 1}
                        </span>
                        <select
                          className="input h-8 flex-1 py-0 text-xs"
                          value={draft.type}
                          onChange={(event) =>
                            updateQuizDraft(index, (current) =>
                              changeDraftType(current, event.target.value as QuizType),
                            )
                          }
                          aria-label={ru.admin.nodes.quizType}
                        >
                          <option value="single">{ru.admin.nodes.quizTypeSingle}</option>
                          <option value="multi">{ru.admin.nodes.quizTypeMulti}</option>
                          <option value="checklist">{ru.admin.nodes.quizTypeChecklist}</option>
                        </select>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm px-1.5"
                            disabled={index === 0}
                            onClick={() => applyQuiz(stepDraft(quizDrafts, draft.id, -1))}
                            aria-label={`${ru.admin.nodes.moveUp} Q${index + 1}`}
                          >
                            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm px-1.5"
                            disabled={index === quizDrafts.length - 1}
                            onClick={() => applyQuiz(stepDraft(quizDrafts, draft.id, 1))}
                            aria-label={`${ru.admin.nodes.moveDown} Q${index + 1}`}
                          >
                            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm px-1.5"
                            disabled={quizDrafts.length >= QUIZ_MAX_QUESTIONS}
                            onClick={() =>
                              applyQuiz([
                                ...quizDrafts.slice(0, index + 1),
                                duplicateDraft(draft, nextQuizId('q'), () => nextQuizId('r')),
                                ...quizDrafts.slice(index + 1),
                              ])
                            }
                            aria-label={`${ru.admin.nodes.duplicateQuestion} Q${index + 1}`}
                          >
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm px-1.5"
                            onClick={() =>
                              applyQuiz(quizDrafts.filter((_, position) => position !== index))
                            }
                            aria-label={`${ru.common.remove} Q${index + 1}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      <p className="mt-1 text-[11px] leading-4 text-faint">{ru.admin.nodes.quizTypeHint}</p>

                      <div className="mt-2 field">
                        <div className="flex items-center justify-between gap-2">
                          <label className="label" htmlFor={`quiz-q-${index}`}>
                            {ru.admin.nodes.quizQuestion}
                          </label>
                          <span
                            className={`font-mono text-[10px] ${qOver ? 'text-bad' : 'text-faint'}`}
                          >
                            {draft.q.length}/{QUIZ_Q_MAX}
                          </span>
                        </div>
                        <AutoTextarea
                          id={`quiz-q-${index}`}
                          className={`input py-2 ${qOver ? 'border-bad/50' : ''}`}
                          value={draft.q}
                          onChange={(event) =>
                            updateQuizDraft(index, (current) => ({ ...current, q: event.target.value }))
                          }
                          maxHeight={160}
                        />
                      </div>

                      <div className="mt-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="label">
                            {draft.type === 'checklist'
                              ? ru.admin.nodes.quizItems
                              : ru.admin.nodes.quizOptions}
                          </span>
                          <span
                            className={`font-mono text-[10px] ${
                              draft.rows.length > maxRows ? 'text-bad' : 'text-faint'
                            }`}
                          >
                            {draft.rows.length}/{maxRows}
                          </span>
                        </div>
                        <p className="mb-2 text-[11px] leading-4 text-faint">
                          {ru.admin.nodes.quizAnswerHint}
                        </p>
                        <div className="space-y-1.5">
                          {draft.rows.map((row, rowIndex) => {
                            const rowOver = row.text.length > QUIZ_OPTION_MAX;
                            const isRowDropTarget =
                              rowDrop?.questionId === draft.id && rowDrop.rowId === row.id;
                            return (
                              <div
                                key={row.id}
                                className={`quiz-answer-row flex items-start gap-2 rounded-lg ${
                                  isRowDropTarget ? 'bg-brass/5 ring-1 ring-brass/30' : ''
                                }`}
                                onDragOver={(event) =>
                                  handleRowDragOver(event, draft.id, row.id)
                                }
                                onDrop={(event) => handleRowDrop(event, index)}
                              >
                                <span
                                  className="mt-1.5 cursor-grab text-faint"
                                  draggable
                                  data-drag-row={`${draft.id}:${row.id}`}
                                  aria-label={`${ru.admin.nodes.dragAnswer} Q${index + 1}.${rowIndex + 1}`}
                                  title={ru.admin.nodes.dragAnswer}
                                  onDragStart={(event) =>
                                    handleRowDragStart(event, draft.id, row.id)
                                  }
                                  onDragEnd={handleRowDragEnd}
                                >
                                  <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
                                </span>
                                <span className="mt-1.5 w-5 shrink-0 text-right font-mono text-[10px] text-faint">
                                  {rowIndex + 1}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <AutoTextarea
                                    className={`input min-h-9 w-full py-1.5 text-xs ${
                                      rowOver ? 'border-bad/50' : ''
                                    }`}
                                    value={row.text}
                                    onChange={(event) =>
                                      updateQuizDraft(index, (current) =>
                                        updateDraftRow(current, row.id, event.target.value),
                                      )
                                    }
                                    ariaLabel={`${ru.admin.nodes.answer} ${rowIndex + 1}`}
                                    maxHeight={120}
                                  />
                                  <p
                                    className={`mt-0.5 text-right font-mono text-[10px] ${
                                      rowOver ? 'text-bad' : 'text-faint'
                                    }`}
                                  >
                                    {row.text.length}/{QUIZ_OPTION_MAX}
                                  </p>
                                </div>
                                <label className="mt-1.5 flex shrink-0 items-center gap-1 text-[11px] text-muted">
                                  <input
                                    type={draft.type === 'single' ? 'radio' : 'checkbox'}
                                    name={draft.type === 'single' ? `quiz-answer-${draft.id}` : undefined}
                                    checked={row.correct}
                                    onChange={() =>
                                      updateQuizDraft(index, (current) =>
                                        toggleDraftRow(current, row.id),
                                      )
                                    }
                                    aria-label={`${ru.admin.nodes.markCorrect} ${rowIndex + 1}`}
                                  />
                                  {ru.admin.nodes.correct}
                                </label>
                                <div className="mt-1 flex shrink-0 items-center gap-0.5">
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm px-1.5"
                                    disabled={rowIndex === 0}
                                    onClick={() =>
                                      updateQuizDraft(index, (current) =>
                                        stepDraftRow(current, row.id, -1),
                                      )
                                    }
                                    aria-label={`${ru.admin.nodes.moveUp} ${rowIndex + 1}`}
                                  >
                                    <ArrowUp className="h-3 w-3" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm px-1.5"
                                    disabled={rowIndex === draft.rows.length - 1}
                                    onClick={() =>
                                      updateQuizDraft(index, (current) =>
                                        stepDraftRow(current, row.id, 1),
                                      )
                                    }
                                    aria-label={`${ru.admin.nodes.moveDown} ${rowIndex + 1}`}
                                  >
                                    <ArrowDown className="h-3 w-3" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm px-1.5"
                                    onClick={() =>
                                      updateQuizDraft(index, (current) =>
                                        duplicateDraftRow(current, row.id, nextQuizId('r')),
                                      )
                                    }
                                    aria-label={`${ru.admin.nodes.duplicateAnswer} ${rowIndex + 1}`}
                                  >
                                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm px-1.5"
                                    onClick={() =>
                                      updateQuizDraft(index, (current) =>
                                        removeDraftRow(current, row.id),
                                      )
                                    }
                                    aria-label={`${ru.admin.nodes.removeAnswer} ${rowIndex + 1}`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={draft.rows.length >= maxRows}
                            onClick={() =>
                              updateQuizDraft(index, (current) =>
                                addDraftRow(current, nextQuizId('r')),
                              )
                            }
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            {ru.admin.nodes.addAnswer}
                          </button>
                        </div>
                      </div>

                      <div className="mt-2 field">
                        <div className="flex items-center justify-between gap-2">
                          <label className="label" htmlFor={`quiz-h-${index}`}>
                            {ru.admin.nodes.quizHint}
                          </label>
                          <span
                            className={`font-mono text-[10px] ${
                              hintOver ? 'text-bad' : 'text-faint'
                            }`}
                          >
                            {draft.hint.length}/{QUIZ_HINT_MAX}
                          </span>
                        </div>
                        <AutoTextarea
                          id={`quiz-h-${index}`}
                          className={`input py-2 ${hintOver ? 'border-bad/50' : ''}`}
                          value={draft.hint}
                          onChange={(event) =>
                            updateQuizDraft(index, (current) => ({
                              ...current,
                              hint: event.target.value,
                            }))
                          }
                          maxHeight={120}
                        />
                      </div>

                      <div className="mt-2 field">
                        <div className="flex items-center justify-between gap-2">
                          <label className="label" htmlFor={`quiz-e-${index}`}>
                            {ru.admin.nodes.quizExplanation}
                          </label>
                          <span
                            className={`font-mono text-[10px] ${
                              explanationOver ? 'text-bad' : 'text-faint'
                            }`}
                          >
                            {draft.explanation.length}/{QUIZ_EXPLANATION_MAX}
                          </span>
                        </div>
                        <p className="mb-1 text-[11px] leading-4 text-faint">
                          {ru.admin.nodes.quizExplanationHint}
                        </p>
                        <AutoTextarea
                          id={`quiz-e-${index}`}
                          className={`input py-2 ${explanationOver ? 'border-bad/50' : ''}`}
                          value={draft.explanation}
                          onChange={(event) =>
                            updateQuizDraft(index, (current) => ({
                              ...current,
                              explanation: event.target.value,
                            }))
                          }
                          maxHeight={160}
                        />
                        {draft.explanation ? (
                          <div className="mt-1 rounded-lg border border-[color:var(--line)] bg-ink-900/40 px-2 py-1.5 text-xs text-muted">
                            <Markdown inline source={draft.explanation} />
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </AdminPanel>

          <AdminPanel>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary btn-sm" disabled={save.isPending || Boolean(limitIssue)} onClick={saveChanges}>
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.admin.nodes.saveChanges}
              </button>
              <button type="button" className="btn btn-sm" disabled={save.isPending || Boolean(limitIssue)} onClick={saveDraft}>
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.admin.nodes.saveDraft}
              </button>
              <button type="button" className="btn btn-sm" disabled={save.isPending || Boolean(limitIssue)} onClick={publish}>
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
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={!editingId}
                aria-expanded={showRevisions}
                onClick={() => setShowRevisions((current) => !current)}
              >
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.admin.revisions.open}
              </button>
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-[11px] text-faint">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.admin.nodes.validateBeforePublish}
            </p>
          </AdminPanel>

          {showRevisions && editingId ? (
            <AdminPanel>
              <RevisionsPanel
                nodeId={editingId}
                expectedVersion={form.version ?? existing?.version ?? 1}
                onRestored={applySaved}
              />
            </AdminPanel>
          ) : null}
        </div>
      </div>
    </div>
  );
}
