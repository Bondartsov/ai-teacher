import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Check, Clock3, Lightbulb, ShieldCheck, X } from 'lucide-react';
import { ru } from '@/locales/ru';
import { Markdown } from '@/components/Markdown';
import {
  QUIZ_COOLDOWN_SECONDS,
  clearCooldown,
  getCooldownUntil,
  secondsLeft,
  startCooldown,
} from '@/lib/quizCooldown';
import { isQuizPassed, quizScorePercent } from '@/lib/quizScore';
import type { Quiz as QuizModel } from '@/lib/types';
import { useAuthStore } from '@/store/useAuthStore';

interface QuizProps {
  nodeId: string;
  quiz: QuizModel[];
  /** Q3: порог сдачи с сервера (1..100), не литерал в компоненте. */
  passThreshold: number;
  bestScore?: number;
  /** Вызывается на каждую проверку квиза, включая провал (запись попытки). */
  onAttempt?: (score: number, passed: boolean) => void;
  onPassed: (score: number) => void;
}

type Answer = number | number[];

function sameSet(selected: number[], expected: number[]): boolean {
  if (selected.length !== expected.length) return false;
  const a = [...selected].sort((x, y) => x - y);
  const b = [...expected].sort((x, y) => x - y);
  return a.every((value, index) => value === b[index]);
}

function isAnswered(question: QuizModel, answer: Answer | undefined): boolean {
  if (answer === undefined) return false;
  if (question.type === 'single') return typeof answer === 'number';
  return Array.isArray(answer) && answer.length > 0;
}

function isCorrect(question: QuizModel, answer: Answer | undefined): boolean {
  if (answer === undefined) return false;
  if (question.type === 'single') return answer === question.answer;
  const selected = Array.isArray(answer) ? answer : [];
  if (question.type === 'multi') {
    const expected = Array.isArray(question.answer) ? question.answer : [];
    return sameSet(selected, expected);
  }
  const items = question.items ?? [];
  const expected = Array.isArray(question.answer) ? question.answer : items.map((_, index) => index);
  return sameSet(selected, expected);
}

export function Quiz({ nodeId, quiz, passThreshold, bestScore = 0, onAttempt, onPassed }: QuizProps) {
  const userId = useAuthStore((state) => state.user?.id ?? '');
  const questions = useMemo(() => quiz, [quiz]);
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const [submitted, setSubmitted] = useState(false);
  const [result, setResult] = useState<'idle' | 'passed' | 'failed'>('idle');
  const [score, setScore] = useState(0);
  const [hints, setHints] = useState<Set<number>>(new Set());
  const [explanations, setExplanations] = useState<Set<number>>(new Set());
  const [cooldownUntil, setCooldownUntil] = useState(() => getCooldownUntil(userId, nodeId));
  const [, setNow] = useState(() => Date.now());

  useEffect(() => {
    setCooldownUntil(getCooldownUntil(userId, nodeId));
    setAnswers({});
    setSubmitted(false);
    setResult('idle');
    setHints(new Set());
    setExplanations(new Set());
  }, [nodeId, userId]);

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNow(now);
      if (now >= cooldownUntil) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  const cooldown = secondsLeft(cooldownUntil);
  const isCooldown = cooldown > 0;
  const answeredCount = questions.filter((question, index) => isAnswered(question, answers[index])).length;

  const toggleMulti = useCallback((index: number, optionIndex: number) => {
    setAnswers((current) => {
      const value = current[index];
      const list = Array.isArray(value) ? value : [];
      const next = list.includes(optionIndex)
        ? list.filter((item) => item !== optionIndex)
        : [...list, optionIndex];
      return { ...current, [index]: next };
    });
    setSubmitted(false);
    setResult('idle');
    setExplanations(new Set());
  }, []);

  const setSingle = useCallback((index: number, optionIndex: number) => {
    setAnswers((current) => ({ ...current, [index]: optionIndex }));
    setSubmitted(false);
    setResult('idle');
    setExplanations(new Set());
  }, []);

  const submit = useCallback(() => {
    if (isCooldown || answeredCount === 0) return;
    const correct = questions.filter((question, index) => isCorrect(question, answers[index])).length;
    const percent = quizScorePercent(correct, questions.length);
    setSubmitted(true);
    setScore(percent);
    const passed = isQuizPassed(percent, passThreshold);
    onAttempt?.(percent, passed);
    if (passed) {
      setResult('passed');
      clearCooldown(userId, nodeId);
      setCooldownUntil(0);
      onPassed(percent);
    } else {
      setResult('failed');
      const until = startCooldown(userId, nodeId, QUIZ_COOLDOWN_SECONDS);
      setCooldownUntil(until);
      setNow(Date.now());
    }
  }, [answeredCount, answers, isCooldown, nodeId, onAttempt, onPassed, passThreshold, questions, userId]);

  const toggleHint = (index: number) => {
    setHints((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const toggleExplanation = (index: number) => {
    setExplanations((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  if (questions.length === 0) {
    return <p className="practice-cap">{ru.admin.nodes.quizEmpty}</p>;
  }

  return (
    <div className="quiz">
      <div className="row-between">
        <p className="practice-cap">{ru.quiz.lead(passThreshold)}</p>
        {bestScore > 0 ? (
          <span className="state-pill" style={{ color: 'var(--ds-good)', borderColor: 'color-mix(in oklch, var(--ds-good) 40%, var(--ds-border))' }}>
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            {ru.quiz.bestScore(bestScore)}
          </span>
        ) : null}
      </div>

      {isCooldown ? (
        <div
          className="panel"
          style={{ padding: '10px 12px', borderColor: 'color-mix(in oklch, var(--ds-warn) 38%, var(--ds-border))' }}
          role="timer"
          aria-live="polite"
          aria-label={ru.a11y.quizTimer}
        >
          <p className="practice-cap" style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ds-warn)' }}>
            <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.quiz.cooldown(cooldown)}
          </p>
          <p className="meta mt-1">{ru.quiz.cooldownNote}</p>
        </div>
      ) : null}

      <ol className="stack" style={{ gap: 0 }}>
        {questions.map((question, index) => {
          const answer = answers[index];
          const answered = isAnswered(question, answer);
          const correct = submitted && answered ? isCorrect(question, answer) : null;
          const options = question.options ?? [];
          const items = question.items ?? [];
          const isMulti = question.type === 'multi' || question.type === 'checklist';
          const selectedList = Array.isArray(answer) ? answer : [];
          const hintId = `quiz-hint-${nodeId}-${index}`;
          const explanationId = `quiz-explanation-${nodeId}-${index}`;
          // Q1: объяснение не спойлерим до проверки ответа.
          const hasExplanation = Boolean(question.explanation?.trim());

          return (
            <li key={`${nodeId}-${index}`}>
              <fieldset className="quiz-block" style={{ border: 0, margin: 0, paddingInline: 0, minWidth: 0 }}>
                <legend style={{ width: '100%', padding: 0 }}>
                  <span className="practice-cap">
                    {ru.quiz.question(index + 1, questions.length)}
                    <span style={{ margin: '0 6px', opacity: 0.5 }}>·</span>
                    {question.type === 'single'
                      ? ru.quiz.singleHint
                      : question.type === 'multi'
                        ? ru.quiz.multiHint
                        : ru.quiz.checklistHint}
                  </span>
                  <Markdown inline className="quiz-q" source={question.q} />
                </legend>

                <div className="quiz-options" role={isMulti ? 'group' : 'radiogroup'}>
                  {(question.type === 'checklist' ? items : options).map((option, optionIndex) => {
                    const checked = isMulti ? selectedList.includes(optionIndex) : answer === optionIndex;
                    const correctIndices =
                      question.type === 'single'
                        ? [typeof question.answer === 'number' ? question.answer : -1]
                        : Array.isArray(question.answer)
                          ? question.answer
                          : items.map((_, itemIndex) => itemIndex);
                    const optionCorrect = correctIndices.includes(optionIndex);
                    const inputId = `quiz-${nodeId}-${index}-${optionIndex}`;
                    const stateClass = submitted && answered
                      ? optionCorrect
                        ? ' is-correct'
                        : checked
                          ? ' is-wrong'
                          : ''
                      : '';
                    return (
                      <label
                        key={inputId}
                        htmlFor={inputId}
                        className={`quiz-opt${checked ? ' is-selected' : ''}${stateClass}`}
                      >
                        <input
                          id={inputId}
                          type={isMulti ? 'checkbox' : 'radio'}
                          name={`quiz-${nodeId}-${index}`}
                          checked={checked}
                          disabled={isCooldown || (submitted && result === 'passed')}
                          onChange={() => {
                            if (isMulti) toggleMulti(index, optionIndex);
                            else setSingle(index, optionIndex);
                          }}
                        />
                        <Markdown inline source={option} />
                      </label>
                    );
                  })}
                </div>

                {question.hint ? (
                  <div>
                    <button
                      type="button"
                      onClick={() => toggleHint(index)}
                      className="btn btn-ghost"
                      style={{ minHeight: 28, paddingInline: 0, fontSize: 10, letterSpacing: '0.08em', textTransform: 'uppercase' }}
                      aria-expanded={hints.has(index)}
                      aria-controls={hintId}
                    >
                      <Lightbulb className="h-3 w-3" aria-hidden="true" />
                      {hints.has(index) ? ru.quiz.hideHint : ru.quiz.showHint}
                    </button>
                    {hints.has(index) ? (
                      <div id={hintId} className="quiz-hint">
                        <Markdown inline source={question.hint} />
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {correct !== null ? (
                  <p className={`quiz-feedback ${correct ? 'is-good' : 'is-bad'}`} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {correct ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <X className="h-3.5 w-3.5" aria-hidden="true" />}
                    {correct ? ru.quiz.answerCorrect : ru.quiz.answerWrong}
                  </p>
                ) : null}

                {submitted && hasExplanation ? (
                  <div>
                    <button
                      type="button"
                      onClick={() => toggleExplanation(index)}
                      className="btn btn-ghost"
                      style={{ minHeight: 28, paddingInline: 0, fontSize: 10, letterSpacing: '0.08em', textTransform: 'uppercase' }}
                      aria-expanded={explanations.has(index)}
                      aria-controls={explanationId}
                    >
                      <BookOpen className="h-3 w-3" aria-hidden="true" />
                      {explanations.has(index) ? ru.quiz.hideExplanation : ru.quiz.showExplanation}
                    </button>
                    {explanations.has(index) ? (
                      <div id={explanationId} className="quiz-hint">
                        <Markdown inline source={question.explanation ?? ''} />
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </fieldset>
            </li>
          );
        })}
      </ol>

      <div className="quiz-actions">
        <button
          type="button"
          onClick={submit}
          disabled={isCooldown || answeredCount === 0 || result === 'passed'}
          className="btn btn-secondary"
        >
          {ru.quiz.submit}
        </button>
        {submitted ? <span className="practice-cap num">{ru.quiz.score(score)}</span> : null}
      </div>

      {result === 'passed' ? (
        <div className="panel" style={{ padding: '10px 12px', borderColor: 'color-mix(in oklch, var(--ds-good) 38%, var(--ds-border))' }} role="status">
          <p className="quiz-feedback is-good" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Check className="h-4 w-4" aria-hidden="true" />
            {ru.quiz.passed}
          </p>
          <p className="meta mt-1">{ru.quiz.passNote}</p>
        </div>
      ) : null}
      {result === 'failed' ? (
        <div className="panel" style={{ padding: '10px 12px', borderColor: 'color-mix(in oklch, var(--ds-bad) 38%, var(--ds-border))' }} role="alert">
          <p className="quiz-feedback is-bad" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <X className="h-4 w-4" aria-hidden="true" />
            {ru.quiz.failed}
          </p>
          <p className="meta mt-1">{ru.quiz.failNote}</p>
        </div>
      ) : null}
      {result === 'idle' && answeredCount === 0 ? (
        <p className="practice-cap">{ru.quiz.needAnswers}</p>
      ) : null}
    </div>
  );
}
