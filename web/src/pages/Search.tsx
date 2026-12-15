import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Loader2, Search as SearchIcon, X } from 'lucide-react';
import { ru } from '@/locales/ru';
import { errorMessage, searchNodes } from '@/lib/api';
import { withAlpha } from '@/lib/color';
import type { SearchHit } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { useTree } from '@/hooks/useTree';

export function Search() {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const openNode = useAppStore((state) => state.openNode);
  const { data: tree } = useTree();

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), 320);
    return () => window.clearTimeout(timer);
  }, [input]);

  const enabled = query.length >= 2;
  const search = useQuery<SearchHit[]>({
    queryKey: ['search', query],
    queryFn: ({ signal }) => searchNodes(query, signal),
    enabled,
    staleTime: 30_000,
    retry: 1,
  });

  const branchColors = useMemo(() => {
    const map = new Map<string, { title: string; color: string }>();
    for (const branch of tree?.branches ?? []) map.set(branch.id, { title: branch.title, color: branch.color });
    return map;
  }, [tree]);

  const results = search.data ?? [];
  const pendingOpenRef = useRef(false);

  const open = useCallback(
    (hit: SearchHit) => {
      openNode(hit.node);
      const params = new URLSearchParams({ branch: hit.node.branchId, node: hit.node.id });
      navigate(`/?${params.toString()}`);
    },
    [navigate, openNode],
  );

  // Enter при новом запросе открывает первый результат только после ответа
  // сервера; старый results[0] из прошлого запроса не должен открываться.
  useEffect(() => {
    // Ручная правка запроса отменяет отложенное открытие по Enter.
    pendingOpenRef.current = false;
  }, [input]);

  useEffect(() => {
    if (!pendingOpenRef.current) return;
    if (search.isError) {
      pendingOpenRef.current = false;
      return;
    }
    if (search.isSuccess && !search.isFetching && query === input.trim()) {
      pendingOpenRef.current = false;
      const first = search.data?.[0];
      if (first) open(first);
    }
  }, [search.isError, search.isSuccess, search.isFetching, search.data, query, input, open]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const next = input.trim();
    if (next.length < 2) return;
    if (next === query && !search.isFetching) {
      if (results[0]) open(results[0]);
      return;
    }
    pendingOpenRef.current = true;
    setQuery(next);
  };

  return (
    <section className="section" style={{ borderTop: 0 }}>
      <div className="container">
        <header className="page-head">
          <p className="eyebrow">02 · {ru.search.eyebrow}</p>
          <h1>{ru.search.title}</h1>
          <p className="lead">{ru.search.lead}</p>
        </header>

        <div style={{ maxWidth: 720 }}>
          <div className="field">
            <label htmlFor="search-input">{ru.search.queryLabel}</label>
            <div className="input-wrap">
              <SearchIcon aria-hidden="true" />
              <input
                ref={inputRef}
                id="search-input"
                type="search"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={onKeyDown}
                placeholder={ru.search.placeholder}
                className="input"
                style={{ paddingRight: 44 }}
                autoComplete="off"
                autoFocus
                aria-describedby="search-status"
              />
              {input ? (
                <button
                  type="button"
                  onClick={() => {
                    setInput('');
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  className="icon-btn"
                  style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', width: 30, height: 30 }}
                  aria-label={ru.search.clear}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <div id="search-status" className="meta" style={{ minHeight: 18, marginTop: 6 }} aria-live="polite">
              {enabled && search.isFetching ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  {ru.common.loading}
                </span>
              ) : enabled && search.isSuccess ? (
                <span>{ru.search.results(results.length)}</span>
              ) : (
                <span>{ru.search.empty}</span>
              )}
            </div>
          </div>
        </div>

        <div style={{ maxWidth: 720, marginTop: 24 }}>
          {search.isError ? (
            <div
              className="panel"
              role="alert"
              style={{ borderColor: 'color-mix(in oklch, var(--ds-bad) 38%, var(--ds-border))' }}
            >
              <p style={{ color: 'var(--ds-bad)', fontSize: 13 }}>{ru.search.error}</p>
              <p className="meta" style={{ marginTop: 4 }}>
                {errorMessage(search.error)}
              </p>
            </div>
          ) : null}

          {enabled && search.isSuccess && results.length === 0 ? (
            <div className="panel">
              <p style={{ fontSize: 13, color: 'var(--ds-muted)' }}>{ru.search.nothing}</p>
            </div>
          ) : null}

          {results.length > 0 ? (
            <ul className="stack" style={{ gap: 0 }}>
              {results.map((hit, index) => {
                const branch = branchColors.get(hit.node.branchId);
                const color = branch?.color ?? '#e8b15c';
                const tier = typeof hit.node.tier === 'number' ? ru.node.tier(hit.node.tier) : null;
                const xp = typeof hit.node.xp === 'number' ? ru.node.xp(hit.node.xp) : null;
                return (
                  <li key={hit.node.id} style={{ borderTop: '1px solid var(--ds-border)' }}>
                    <button
                      type="button"
                      onClick={() => open(hit)}
                      className="search-hit"
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'auto 1fr auto',
                        gap: 14,
                        alignItems: 'flex-start',
                        width: '100%',
                        padding: '16px 0',
                        textAlign: 'left',
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 4 }}>
                        <span className="num" style={{ fontSize: 11, color: 'var(--ds-faint)' }}>
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <span
                          style={{ width: 6, height: 6, borderRadius: 999, background: withAlpha(color, 0.9) }}
                          aria-hidden="true"
                        />
                      </span>
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
                          <span className="h3" style={{ fontSize: 20 }}>
                            {hit.node.title}
                          </span>
                          <span className="meta">
                            {hit.branchTitle ?? branch?.title ?? ru.common.unknown}
                            {tier ? ` · ${tier}` : ''}
                          </span>
                        </span>
                        <span style={{ display: 'block', marginTop: 5, fontSize: 13, lineHeight: 1.55, color: 'var(--ds-muted)' }}>
                          {hit.snippet ?? hit.node.summary}
                        </span>
                        <span className="eyebrow" style={{ display: 'inline-flex', gap: 8, marginTop: 8 }}>
                          {xp ? <span>{xp}</span> : null}
                          <span style={{ color: 'var(--ds-faint)' }}>
                            {xp ? '· ' : ''}
                            {ru.search.open}
                          </span>
                        </span>
                      </span>
                      <ArrowUpRight
                        className="h-4 w-4"
                        style={{ marginTop: 4, color: 'var(--ds-faint)', flexShrink: 0 }}
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </div>
    </section>
  );
}
