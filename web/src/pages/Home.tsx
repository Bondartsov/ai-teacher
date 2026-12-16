import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Lock, RotateCcw, Waypoints } from 'lucide-react';
import { ru } from '@/locales/ru';
import { formatNumber } from '@/lib/format';
import {
  computeLevel,
  levelProgress,
  nextRecommendedNode,
  nodeState,
  totalXp,
} from '@/lib/progression';
import type { Branch, NodeState, TreeNode } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { useTree } from '@/hooks/useTree';
import { useAuthStore } from '@/store/useAuthStore';
import { BranchIcon } from '@/components/BranchIcon';
import { NodePanel } from '@/components/NodePanel';

type Filter = 'all' | 'available' | 'studied';
type BranchVisualState = 'completed' | 'progress' | 'available' | 'soon' | 'locked';

interface BranchPoint {
  branch: Branch;
  x: number;
  y: number;
  total: number;
  done: number;
  percent: number;
  state: BranchVisualState;
  xpDone: number;
  xpTotal: number;
}

const INNER_RX = 26;
const INNER_RY = 23;
const OUTER_RX = 43;
const OUTER_RY = 38;

const NODE_BOX_W = 136;
const NODE_BOX_H = 127;
const NODE_BOX_TOP = 41;
const NODE_GAP = 36;
const STAGE_EDGE = 12;
const RELAX_STEPS = 60;
/** Угол узла жёстко закреплён: 360° / количество ветвей. */
const ANGLE_LOCK = 0.22;
/** Радиальное отталкивание — «магнит» работает вдоль луча, не меняя угол. */
const RADIAL_REPULSION = 0.55;

const FILTERS: ReadonlyArray<{ id: Filter; label: string }> = [
  { id: 'all', label: ru.home.filterAll },
  { id: 'available', label: ru.home.filterAvailable },
  { id: 'studied', label: ru.home.filterStudied },
];

const BRANCH_STATE_LABEL: Record<BranchVisualState, string> = {
  completed: ru.status.completed,
  progress: ru.status.inProgress,
  available: ru.status.available,
  soon: ru.status.soon,
  locked: ru.status.locked,
};

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function nodeStateLabel(state: NodeState): string {
  switch (state) {
    case 'completed':
      return ru.status.completed;
    case 'in-progress':
      return ru.status.inProgress;
    case 'available':
      return ru.status.available;
    default:
      return ru.status.locked;
  }
}

function curve(
  a: { x: number; y: number },
  b: { x: number; y: number },
  bend: number,
): string {
  const x1 = a.x * 10;
  const y1 = a.y * 10;
  const x2 = b.x * 10;
  const y2 = b.y * 10;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const mx = (x1 + x2) / 2 + nx * bend * len;
  const my = (y1 + y2) / 2 + ny * bend * len;
  return `M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`;
}

function matchesFilter(point: BranchPoint, filter: Filter): boolean {
  if (filter === 'all') return true;
  if (filter === 'available') return point.state === 'available' || point.state === 'progress';
  return point.done > 0;
}

interface LayoutAnchor {
  id: string;
  x: number;
  y: number;
}

/**
 * Раскладка «360° / количество ветвей».
 *
 * Угол каждого узла жёстко закреплён: опорные точки уже распределены равными
 * секторами вокруг центра. Магнит работает только вдоль луча — он раздвигает
 * узлы по радиусу, если те оказались слишком близко, но никогда не меняет угол.
 * Поэтому новые ветви из админки автоматически получают следующий свободный
 * сектор, а установленный порядок остаётся ровным и предсказуемым.
 */
function repulseLayout(
  anchors: ReadonlyArray<LayoutAnchor>,
  stageW: number,
  stageH: number,
): Map<string, { x: number; y: number }> {
  const items = anchors.map((anchor) => ({
    id: anchor.id,
    ax: (anchor.x / 100) * stageW,
    ay: (anchor.y / 100) * stageH,
    x: (anchor.x / 100) * stageW,
    y: (anchor.y / 100) * stageH,
  }));
  const nodeW = stageW < 1100 ? 122 : NODE_BOX_W;
  const minDistance = Math.max(nodeW, NODE_BOX_H) + NODE_GAP;
  const minX = nodeW / 2 + STAGE_EDGE;
  const maxX = stageW - nodeW / 2 - STAGE_EDGE;
  const minY = NODE_BOX_TOP + STAGE_EDGE;
  const maxY = stageH - (NODE_BOX_H - NODE_BOX_TOP) - STAGE_EDGE;
  const center =
    items.find((item) => Math.abs(item.ax - stageW / 2) < 1 && Math.abs(item.ay - stageH / 2) < 1) ??
    items[0];

  for (let step = 0; step < RELAX_STEPS; step += 1) {
    // Жёсткая фиксация угла и радиуса: 360° делится поровну между всеми ветвями.
    for (const item of items) {
      item.x += (item.ax - item.x) * ANGLE_LOCK;
      item.y += (item.ay - item.y) * ANGLE_LOCK;
    }

    // Радиальный «магнит»: раздвигаем только по лучу из центра, угол не трогаем.
    if (center) {
      for (let i = 0; i < items.length; i += 1) {
        for (let j = i + 1; j < items.length; j += 1) {
          const a = items[i];
          const b = items[j];
          if (a === center || b === center) continue;
          const distance = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          if (distance >= minDistance) continue;
          const push = (minDistance - distance) * 0.5 * RADIAL_REPULSION;
          for (const item of [a, b]) {
            const rx = item.x - center.x;
            const ry = item.y - center.y;
            const length = Math.hypot(rx, ry) || 1;
            item.x += (rx / length) * push;
            item.y += (ry / length) * push;
          }
        }
      }
    }

    for (const item of items) {
      item.x = Math.min(Math.max(item.x, minX), maxX);
      item.y = Math.min(Math.max(item.y, minY), maxY);
    }
  }

  return new Map(
    items.map((item) => [item.id, { x: (item.x / stageW) * 100, y: (item.y / stageH) * 100 }]),
  );
}

interface MapNodeProps {
  point: BranchPoint;
  center: boolean;
  selected: boolean;
  dim: boolean;
  onSelect: (branch: Branch) => void;
  onHover: (branchId: string | null) => void;
}

function MapNode({ point, center, selected, dim, onSelect, onHover }: MapNodeProps) {
  const { branch, state } = point;
  const style = {
    left: `${point.x}%`,
    top: `${point.y}%`,
    '--bh': branch.color,
    '--p': point.percent,
    '--ring': state === 'completed' ? 'var(--ds-good)' : branch.color,
  } as CSSProperties;

  return (
    <button
      type="button"
      className={`map-node${center ? ' is-center' : ''} is-${state}${selected ? ' is-selected' : ''}${dim ? ' is-dim' : ''}`}
      data-branch-id={branch.id}
      style={style}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(branch);
      }}
      onPointerEnter={() => onHover(branch.id)}
      onPointerLeave={() => onHover(null)}
      aria-label={ru.home.stateAria(branch.title, BRANCH_STATE_LABEL[state])}
      title={branch.description ?? branch.title}
    >
      <span className="node-orb">
        <span className="node-aura" />
        <span className="node-ring" />
        <span className="node-orbit" />
        <span className="node-scan" />
        <span className="node-sat" />
        <span className="node-sat-b" />
        <span className="node-disc">
          <BranchIcon name={branch.icon} />
          {state === 'completed' ? (
            <span className="node-badge">
              <Check aria-hidden="true" />
            </span>
          ) : state === 'locked' || state === 'soon' ? (
            <span className="node-badge">
              <Lock aria-hidden="true" />
            </span>
          ) : null}
        </span>
      </span>
      <span className="node-label">{branch.title}</span>
      <span className="node-meta">
        {state === 'soon'
          ? ru.status.soon
          : state === 'locked'
            ? ru.home.levelMeta(branch.requiredLevel)
            : `${point.done}/${point.total}`}
      </span>
    </button>
  );
}

function HeroOrbit({ branches }: { branches: Branch[] }) {
  const dots = branches.map((branch, index) => {
    const angle = (index / Math.max(1, branches.length)) * Math.PI * 2 - Math.PI / 2;
    return {
      branch,
      left: 50 + Math.cos(angle) * 42,
      top: 50 + Math.sin(angle) * 42,
    };
  });

  return (
    <div className="orbit-wrap" aria-hidden="true">
      <div className="orbit-cap">
        <span>{ru.home.orbitFocus}</span>
        <span>{ru.home.orbitCenter}</span>
      </div>
      <div className="orbit">
        <div className="orbit-ring r1" />
        <div className="orbit-ring r2" />
        <div className="orbit-ring r3" />
        <div className="orbit-rotor">
          {dots.map((dot) => (
            <span
              key={dot.branch.id}
              className="orbit-dot"
              style={{ left: `${dot.left}%`, top: `${dot.top}%`, '--bh': dot.branch.color } as CSSProperties}
              title={dot.branch.title}
            />
          ))}
        </div>
        <div className="orbit-core" data-label={ru.home.orbitBranches(branches.length)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="M12 3l1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6Z" />
          </svg>
        </div>
      </div>
      <div className="orbit-legend">
        <span className="legend-item">
          <i className="legend-dot" style={{ '--dot': 'var(--ds-good)' } as CSSProperties} />
          {ru.home.legendStudied}
        </span>
        <span className="legend-item">
          <i className="legend-dot" style={{ '--dot': 'var(--ds-accent)' } as CSSProperties} />
          {ru.home.legendProgress}
        </span>
        <span className="legend-item">
          <i className="legend-dot" style={{ '--dot': 'var(--ds-faint)' } as CSSProperties} />
          {ru.home.legendLocked}
        </span>
      </div>
    </div>
  );
}

export function Home() {
  const { data, isLoading, isError, refetch } = useTree();
  const [searchParams, setSearchParams] = useSearchParams();
  const branches = data?.branches ?? [];
  const nodes = data?.nodes ?? [];

  const progress = useAppStore((state) => state.progress);
  const selectedBranchId = useAppStore((state) => state.selectedBranchId);
  const selectedNodeId = useAppStore((state) => state.selectedNodeId);
  const selectBranch = useAppStore((state) => state.selectBranch);
  const openNode = useAppStore((state) => state.openNode);
  const closeNode = useAppStore((state) => state.closeNode);
  const showDrafts = useAppStore((state) => state.showDrafts);
  const setShowDrafts = useAppStore((state) => state.setShowDrafts);
  const adminToken = useAppStore((state) => state.adminToken);
  const authRole = useAuthStore((state) => state.user?.role);
  const canSeeDrafts = adminToken.length > 0 || authRole === 'admin';

  const [filter, setFilter] = useState<Filter>('all');
  const [hoveredBranchId, setHoveredBranchId] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const rect = stage.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [isLoading, isError, branches]);

  const completedSet = useMemo(() => new Set(progress.completedNodes), [progress.completedNodes]);
  const completedTotal = nodes.filter((node) => completedSet.has(node.id)).length;
  const xp = totalXp(nodes, progress.completedNodes);
  const level = computeLevel(xp);
  const levelInfo = levelProgress(xp);
  const globalNext = useMemo(
    () => nextRecommendedNode(nodes, progress, level),
    [nodes, progress, level],
  );

  const visibleBranches = useMemo(
    () => branches.filter((branch) => showDrafts || branch.status !== 'draft'),
    [branches, showDrafts],
  );

  const basePoints = useMemo<BranchPoint[]>(() => {
    const centerBranch = visibleBranches.length
      ? visibleBranches.reduce((hub, branch) => (branch.sortOrder < hub.sortOrder ? branch : hub))
      : null;
    const orbitBranches = visibleBranches
      .filter((branch) => branch.id !== centerBranch?.id)
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const coords = new Map<string, { x: number; y: number }>();

    if (centerBranch) coords.set(centerBranch.id, { x: 50, y: 50 });
    // 360 градусов делим поровну на все ветви — угол направления фиксирован.
    const step = (Math.PI * 2) / Math.max(1, orbitBranches.length);
    orbitBranches.forEach((branch, index) => {
      const angle = -Math.PI / 2 + index * step;
      const outer = branch.requiredLevel > 2;
      coords.set(branch.id, {
        x: 50 + Math.cos(angle) * (outer ? OUTER_RX : INNER_RX),
        y: 50 + Math.sin(angle) * (outer ? OUTER_RY : INNER_RY),
      });
    });

    if (stageSize.w > 0 && stageSize.h > 0) {
      const anchors = orbitBranches.map((branch) => {
        const position = coords.get(branch.id) ?? { x: 50, y: 50 };
        return { id: branch.id, x: position.x, y: position.y };
      });
      const relaxed = repulseLayout(anchors, stageSize.w, stageSize.h);
      relaxed.forEach((position, id) => coords.set(id, position));
    }

    return visibleBranches.map((branch) => {
      const position = coords.get(branch.id) ?? { x: 50, y: 50 };
      const branchNodeList = nodes.filter((node) => node.branchId === branch.id);
      const done = branchNodeList.filter((node) => completedSet.has(node.id)).length;
      const total = branchNodeList.length;
      const percent = total > 0 ? Math.round((done / total) * 100) : 0;
      const xpDone = branchNodeList.reduce(
        (sum, node) => (completedSet.has(node.id) ? sum + Math.max(0, node.xp) : sum),
        0,
      );
      const xpTotal = branchNodeList.reduce((sum, node) => sum + Math.max(0, node.xp), 0);
      let state: BranchVisualState = 'available';
      if (branch.status === 'soon') state = 'soon';
      else if (branch.requiredLevel > level) state = 'locked';
      else if (total > 0 && done >= total) state = 'completed';
      else if (done > 0) state = 'progress';

      return {
        branch,
        x: position.x,
        y: position.y,
        total,
        done,
        percent,
        state,
        xpDone,
        xpTotal,
      };
    });
  }, [visibleBranches, nodes, completedSet, level, stageSize]);

  /** Выталкивание вокруг hovered-ветви — поверх уже посчитанной раскладки, без повтора repulse. */
  const points = useMemo<BranchPoint[]>(() => {
    if (!hoveredBranchId || stageSize.w <= 0 || stageSize.h <= 0) return basePoints;
    const centerBranchId = visibleBranches.length
      ? visibleBranches.reduce((hub, branch) => (branch.sortOrder < hub.sortOrder ? branch : hub)).id
      : undefined;
    const hovered = basePoints.find((point) => point.branch.id === hoveredBranchId);
    if (!hovered) return basePoints;

    const radius = Math.min(310, Math.max(160, stageSize.w * 0.18));
    const maxPush = stageSize.w < 1200 ? 8 : 24;
    const hx = (hovered.x / 100) * stageSize.w;
    const hy = (hovered.y / 100) * stageSize.h;

    return basePoints.map((point) => {
      if (point.branch.id === hoveredBranchId || point.branch.id === centerBranchId) return point;
      const dx = (point.x / 100) * stageSize.w - hx;
      const dy = (point.y / 100) * stageSize.h - hy;
      const distance = Math.hypot(dx, dy);
      if (distance <= 0 || distance >= radius) return point;
      const push = (1 - distance / radius) * maxPush;
      return {
        ...point,
        x: point.x + ((dx / distance) * push * 100) / stageSize.w,
        y: point.y + ((dy / distance) * push * 100) / stageSize.h,
      };
    });
  }, [basePoints, hoveredBranchId, stageSize, visibleBranches]);

  const centerPoint = useMemo(() => {
    if (points.length === 0) return null;
    return points.reduce((hub, point) =>
      point.branch.sortOrder < hub.branch.sortOrder ? point : hub,
    );
  }, [points]);

  const selectedPoint = useMemo(
    () => points.find((point) => point.branch.id === selectedBranchId) ?? null,
    [points, selectedBranchId],
  );

  const selectedBranch = selectedPoint?.branch ?? null;
  const drawerNodes = useMemo(() => {
    if (!selectedBranch) return [];
    return nodes
      .filter((node) => node.branchId === selectedBranch.id)
      .sort((a, b) => a.tier - b.tier || a.sortOrder - b.sortOrder);
  }, [nodes, selectedBranch]);

  /** Заголовки узлов, которые требуются внутри выбранной ветви (только из реальных данных). */
  const lockRequirementTitles = useMemo(() => {
    const requiredIds = new Set(drawerNodes.flatMap((node) => node.requires));
    if (requiredIds.size === 0) return [];
    const titleById = new Map(nodes.map((node) => [node.id, node.title]));
    return [...requiredIds]
      .map((id) => titleById.get(id))
      .filter((title): title is string => Boolean(title));
  }, [drawerNodes, nodes]);

  const branchNext = useMemo(
    () =>
      selectedBranch
        ? nextRecommendedNode(nodes, progress, level, selectedBranch.id)
        : null,
    [selectedBranch, nodes, progress, level],
  );

  const drawerTarget = useMemo(() => {
    if (!selectedBranch) return null;
    return (
      branchNext ??
      drawerNodes.find((node) => nodeState(node, progress, level) !== 'locked') ??
      drawerNodes[0] ??
      null
    );
  }, [selectedBranch, branchNext, drawerNodes, progress, level]);

  const updateParams = useCallback(
    (branchId: string | null, nodeId: string | null) => {
      const next = new URLSearchParams();
      if (branchId) next.set('branch', branchId);
      if (nodeId) next.set('node', nodeId);
      // push, а не replace: история браузера должна отражать открытие/закрытие
      // ветви и узла, а эффект ниже синхронизирует state при back/forward.
      setSearchParams(next);
    },
    [setSearchParams],
  );

  const paramsKey = searchParams.toString();

  useEffect(() => {
    if (!data) return;
    const nodeParam = searchParams.get('node');
    const branchParam = searchParams.get('branch');
    if (nodeParam) {
      const found = nodes.find((node) => node.id === nodeParam);
      if (found) {
        selectBranch(found.branchId);
        openNode(found);
        return;
      }
    }
    // В URL нет актуального узла — закрываем модалку даже при переходе по
    // ссылке «Древо» из шапки, когда меняется только searchParams.
    closeNode();
    if (branchParam) {
      const found = branches.find((branch) => branch.id === branchParam);
      if (found) {
        selectBranch(found.id);
        return;
      }
    }
    selectBranch(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramsKey, data]);

  useEffect(() => {
    if (isError && showDrafts) setShowDrafts(false);
  }, [isError, showDrafts, setShowDrafts]);

  useEffect(() => {
    if (!data || !selectedBranchId) return;
    const branch = branches.find((item) => item.id === selectedBranchId);
    const visible = branch && (showDrafts || branch.status !== 'draft');
    if (!visible) {
      selectBranch(null);
      updateParams(null, null);
    }
  }, [data, branches, selectedBranchId, showDrafts, selectBranch, updateParams]);

  const handleSelectBranch = useCallback(
    (branch: Branch) => {
      selectBranch(branch.id);
      updateParams(branch.id, null);
    },
    [selectBranch, updateParams],
  );

  const handleCloseBranch = useCallback(() => {
    const branchId = selectedBranchId;
    selectBranch(null);
    updateParams(null, null);
    if (!branchId) return;
    // Панель уже скрыта — возвращаем фокус на кнопку ветви-инициатора.
    window.requestAnimationFrame(() => {
      // Ищем по dataset, а не через селектор: спецсимволы в ID не требуют экранирования.
      Array.from(document.querySelectorAll<HTMLButtonElement>('.map-node'))
        .find((element) => element.dataset.branchId === branchId)
        ?.focus();
    });
  }, [selectBranch, selectedBranchId, updateParams]);

  const handleOpenNode = useCallback(
    (node: TreeNode) => {
      selectBranch(node.branchId);
      openNode(node);
      updateParams(node.branchId, node.id);
    },
    [openNode, selectBranch, updateParams],
  );

  const handleCloseNode = useCallback(() => {
    closeNode();
    updateParams(selectedBranchId, null);
  }, [closeNode, selectedBranchId, updateParams]);

  const handleToggleDrafts = useCallback(
    (value: boolean) => {
      setShowDrafts(value);
      if (!value && selectedBranch?.status === 'draft') {
        selectBranch(null);
        updateParams(null, null);
      }
    },
    [selectedBranch, selectBranch, setShowDrafts, updateParams],
  );

  const handleFilter = useCallback(
    (nextFilter: Filter) => {
      setFilter(nextFilter);
      if (selectedPoint && !matchesFilter(selectedPoint, nextFilter)) {
        selectBranch(null);
        updateParams(null, null);
      }
    },
    [selectedPoint, selectBranch, updateParams],
  );

  useEffect(() => {
    if (!selectedBranchId || selectedNodeId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      handleCloseBranch();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selectedBranchId, selectedNodeId, handleCloseBranch]);

  if (isError && !data) {
    return (
      <section className="section hero">
        <div className="container">
          <div className="panel" style={{ maxWidth: 520, marginInline: 'auto', textAlign: 'center' }}>
            <Waypoints className="mx-auto h-10 w-10 text-faint" aria-hidden="true" />
            <h1 className="mt-4" style={{ fontSize: 30 }}>
              {ru.home.errorTree}
            </h1>
            <p className="lead mt-2">{ru.home.retryTree}</p>
            <button type="button" onClick={() => void refetch()} className="btn btn-primary mt-5">
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              {ru.common.retry}
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (isLoading && branches.length === 0) {
    return (
      <section className="section hero">
        <div className="container">
          <p className="eyebrow">{ru.home.eyebrow()}</p>
          <div className="skeleton mt-5 h-16 w-3/4" />
          <div className="skeleton mt-3 h-4 w-1/2" />
          <div className="skeleton mt-10 h-64 w-full" />
        </div>
      </section>
    );
  }

  const selectedIndex = selectedBranch
    ? visibleBranches.findIndex((branch) => branch.id === selectedBranch.id)
    : -1;

  const drawerNote = selectedPoint
    ? selectedPoint.state === 'locked'
      ? ru.node.lockedBody(selectedBranch?.requiredLevel ?? null)
      : selectedPoint.state === 'soon'
        ? ru.home.drawerSoon
        : ru.home.drawerHint
    : ru.home.drawerHint;

  const drawerCta =
    selectedPoint?.state === 'soon' ? (
      <>
        <button type="button" className="btn btn-secondary" disabled>
          {ru.home.whatInside}
        </button>
        <p className="practice-cap">{ru.home.drawerSoon}</p>
      </>
    ) : selectedPoint?.state === 'locked' ? (
      <>
        <button type="button" className="btn btn-secondary" disabled>
          {ru.home.condition}
        </button>
        <p className="practice-cap">
          {ru.home.drawerLockHint(
            selectedBranch?.requiredLevel ?? 0,
            lockRequirementTitles.join(', '),
          )}
        </p>
      </>
    ) : (
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => drawerTarget && handleOpenNode(drawerTarget)}
        disabled={!drawerTarget}
      >
        {selectedPoint && selectedPoint.total > 0 && selectedPoint.done >= selectedPoint.total
          ? ru.home.branchDone
          : ru.home.openBranchCta}
      </button>
    );

  return (
    <>
      <section className="section hero">
        <div className="container hero-grid">
          <div className="hero-copy">
            <p className="eyebrow">{ru.home.eyebrow(visibleBranches.length)}</p>
            <h1>
              {ru.home.title} {ru.home.titleAccent}
            </h1>
            <p className="lead">{ru.home.lead}</p>
            <div className="hero-cta">
              {globalNext ? (
                <button type="button" className="btn btn-primary" onClick={() => handleOpenNode(globalNext)}>
                  {ru.home.startLearning}
                </button>
              ) : null}
              <a className={`btn ${globalNext ? 'btn-ghost btn-arrow' : 'btn-primary'}`} href="#map">
                {ru.home.toMap}
              </a>
            </div>
            <div className="hero-meta">
              <div className="meta-item">
                <span className="meta-num">{visibleBranches.length}</span>
                <span className="meta-label">{ru.home.branchesTitle}</span>
              </div>
              <div className="meta-item">
                <span className="meta-num">{formatNumber(nodes.length)}</span>
                <span className="meta-label">{ru.admin.dashboard.nodes}</span>
              </div>
              <div className="meta-item">
                <span className="meta-num">{levelInfo.level}</span>
                <span className="meta-label">{ru.level.label}</span>
              </div>
              <div className="meta-item">
                <span className="meta-num">
                  {completedTotal}
                  <span style={{ color: 'var(--ds-faint)', fontSize: 13 }}> / {nodes.length || '—'}</span>
                </span>
                <span className="meta-label">{ru.status.completed}</span>
              </div>
            </div>
          </div>
          <HeroOrbit branches={visibleBranches} />
        </div>
      </section>

      <section className="section" id="map">
        <div className="container">
          <div className="section-head">
            <p className="eyebrow">{ru.home.mapEyebrow}</p>
            <h2>{ru.home.mapTitle}</h2>
            <p className="lead">{ru.home.mapLead}</p>
          </div>

          <div className="map-head">
            <span className="map-count">{ru.home.mapCount(visibleBranches.length, nodes.length)}</span>
            <div className="stage-level" aria-label={ru.a11y.progress}>
              <span className="lvl">
                {ru.level.short} {levelInfo.level}
              </span>
              <span className="xp-track">
                <i style={{ width: `${Math.max(0.01, levelInfo.percent)}%` }} />
              </span>
              <span className="xp-value">
                {formatNumber(xp)} / {formatNumber(levelInfo.next)} XP
              </span>
            </div>
            <div className="stage-filters">
              <div className="segmented" role="group" aria-label={ru.home.filterLabel}>
                {FILTERS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`seg${filter === item.id ? ' is-active' : ''}`}
                    aria-pressed={filter === item.id}
                    onClick={() => handleFilter(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {canSeeDrafts ? (
                <button
                  type="button"
                  className={`demo-chip${showDrafts ? ' is-active' : ''}`}
                  aria-pressed={showDrafts}
                  onClick={() => handleToggleDrafts(!showDrafts)}
                >
                  {ru.home.drafts}
                </button>
              ) : null}
            </div>
          </div>

          <div className={`stage${selectedBranch ? ' is-drawer' : ''}`} ref={stageRef}>
            <div
              className="map"
              onClick={(event) => {
                if ((event.target as Element).closest('.map-node')) return;
                handleCloseBranch();
              }}
            >
              <div className="map-depth">
                <div className="map-world">
                  <svg className="map-orbits" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
                    <ellipse cx="500" cy="500" rx="260" ry="230" />
                    <ellipse cx="500" cy="500" rx="320" ry="315" />
                    <ellipse cx="500" cy="500" rx="430" ry="380" />
                  </svg>

                  <svg className="map-lines" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
                    <defs>
                      <filter id="lineGlow" x="-40%" y="-40%" width="180%" height="180%">
                        <feGaussianBlur stdDeviation="2.4" result="b" />
                        <feMerge>
                          <feMergeNode in="b" />
                          <feMergeNode in="SourceGraphic" />
                        </feMerge>
                      </filter>
                      {centerPoint
                        ? points
                            .filter((point) => point.branch.id !== centerPoint.branch.id)
                            .map((point) => (
                              <linearGradient
                                key={point.branch.id}
                                id={`g-${point.branch.id}`}
                                gradientUnits="userSpaceOnUse"
                                x1={centerPoint.x * 10}
                                y1={centerPoint.y * 10}
                                x2={point.x * 10}
                                y2={point.y * 10}
                              >
                                <stop offset="0" stopColor="var(--ds-accent)" stopOpacity="0.8" />
                                <stop offset="0.45" stopColor={centerPoint.branch.color} stopOpacity="0.55" />
                                <stop offset="1" stopColor={point.branch.color} stopOpacity="0.95" />
                              </linearGradient>
                            ))
                        : null}
                    </defs>

                    {centerPoint
                      ? points
                          .filter((point) => point.branch.id !== centerPoint.branch.id)
                          .map((point, index) => {
                            const d = curve(
                              centerPoint,
                              point,
                              (index % 2 ? 1 : -1) * (0.09 + (index % 3) * 0.025),
                            );
                            const hot = selectedBranchId === point.branch.id;
                            const hover = hoveredBranchId === point.branch.id;
                            // Линия наследует состояние узла: при фильтре скрываются и узлы, и связи.
                            const dim =
                              !matchesFilter(point, filter) || !matchesFilter(centerPoint, filter);
                            const stateClass = `${hot ? ' is-hot' : ''}${hover ? ' is-hover' : ''}${dim ? ' is-dim' : ''}`;
                            const stroke = `url(#g-${point.branch.id})`;
                            return (
                              <g key={point.branch.id}>
                                <path
                                  className={`glow${stateClass}`}
                                  d={d}
                                  style={{ stroke }}
                                />
                                <path
                                  className={`base${stateClass}`}
                                  d={d}
                                  style={{ stroke }}
                                />
                                <path
                                  className={`flow${stateClass}`}
                                  d={d}
                                  style={{ stroke, animationDelay: `-${(index * 0.7).toFixed(2)}s` }}
                                />
                              </g>
                            );
                          })
                      : null}

                  </svg>

                  {points.map((point) => (
                    <MapNode
                      key={point.branch.id}
                      point={point}
                      center={point.branch.id === centerPoint?.branch.id}
                      selected={selectedBranchId === point.branch.id}
                      dim={!matchesFilter(point, filter)}
                      onSelect={handleSelectBranch}
                      onHover={setHoveredBranchId}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="mobile-list" aria-label={ru.home.branchesTitle}>
              <div className="mobile-list-grid">
                {points.map((point) => (
                  <button
                    key={point.branch.id}
                    type="button"
                    className={`mobile-card${matchesFilter(point, filter) ? '' : ' is-dim'}`}
                    style={{ '--bh': point.branch.color } as CSSProperties}
                    onClick={() => handleSelectBranch(point.branch)}
                  >
                    <span className="mobile-card-top">
                      <BranchIcon name={point.branch.icon} />
                      <span className="name">{point.branch.title}</span>
                    </span>
                    <span className="mini-track">
                      <i style={{ width: `${point.percent}%` }} />
                    </span>
                    <small>
                      {point.state === 'soon'
                        ? ru.status.soon
                        : point.state === 'locked'
                          ? ru.home.levelMeta(point.branch.requiredLevel)
                          : `${point.done}/${point.total} · ${BRANCH_STATE_LABEL[point.state]}`}
                    </small>
                  </button>
                ))}
              </div>
            </div>

            {selectedBranch ? (
              <div className="drawer-backdrop" onClick={handleCloseBranch} aria-hidden="true" />
            ) : null}

            <aside className="drawer" aria-label={ru.home.drawerNodes} aria-hidden={!selectedBranch}>
              {selectedPoint && selectedBranch ? (
                <div
                  className="drawer-body"
                  style={{ '--bh': selectedBranch.color } as CSSProperties}
                >
                  <div className="drawer-head">
                    <span className="eyebrow">
                      {ru.home.drawerEyebrow(
                        pad(Math.max(0, selectedIndex) + 1),
                        pad(visibleBranches.length),
                        selectedBranch.requiredLevel,
                      )}
                    </span>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={handleCloseBranch}
                      aria-label={ru.home.drawerClose}
                    >
                      ×
                    </button>
                  </div>
                  <div>
                    <h3>{selectedBranch.title}</h3>
                    <div style={{ marginTop: 10 }}>
                      <span className="state-pill">
                        <i
                          className="state-dot"
                          style={
                            {
                              '--sc':
                                selectedPoint.state === 'completed'
                                  ? 'var(--ds-good)'
                                  : selectedPoint.state === 'progress'
                                    ? 'var(--ds-accent)'
                                    : selectedPoint.state === 'available'
                                      ? selectedBranch.color
                                      : 'var(--ds-faint)',
                            } as CSSProperties
                          }
                        />
                        {BRANCH_STATE_LABEL[selectedPoint.state]}
                      </span>
                    </div>
                  </div>
                  <p className="drawer-desc">{selectedBranch.description}</p>
                  <div className="drawer-stats">
                    <div>
                      <div className="stat-k">{ru.admin.dashboard.nodes}</div>
                      <div className="stat-v">
                        {selectedPoint.done} / {selectedPoint.total}
                      </div>
                    </div>
                    <div>
                      <div className="stat-k">{ru.home.drawerXp}</div>
                      <div className="stat-v num">
                        {formatNumber(selectedPoint.xpDone)} / {formatNumber(selectedPoint.xpTotal)}
                      </div>
                    </div>
                    <div>
                      <div className="stat-k">{ru.home.drawerLevel}</div>
                      <div className="stat-v">{selectedBranch.requiredLevel}</div>
                    </div>
                  </div>
                  <div className="drawer-progress">
                    <div className="progress-track">
                      <i
                        style={{
                          width: `${selectedPoint.percent}%`,
                          '--grad':
                            selectedPoint.state === 'completed'
                              ? 'var(--ds-good)'
                              : selectedBranch.color,
                        } as CSSProperties}
                      />
                    </div>
                    <div className="progress-cap">
                      <span>{ru.home.drawerProgress}</span>
                      <span>{selectedPoint.percent}%</span>
                    </div>
                  </div>
                  <div>
                    <div className="group-head" style={{ marginBottom: 2 }}>
                      <span className="group-title">{ru.home.drawerNodes}</span>
                      <span className="group-note">{ru.home.drawerTotal(drawerNodes.length)}</span>
                    </div>
                    <div className="branch-nodes">
                      {drawerNodes.map((node) => {
                        const rawState = nodeState(node, progress, level);
                        const state: NodeState =
                          selectedPoint.state === 'locked' || selectedPoint.state === 'soon'
                            ? 'locked'
                            : rawState;
                        return (
                          <button
                            key={node.id}
                            type="button"
                            className="branch-node is-link"
                            style={{ '--nc': selectedBranch.color } as CSSProperties}
                            onClick={() => handleOpenNode(node)}
                          >
                            <BranchIcon name={selectedBranch.icon} className="bn-icon" />
                            <span className="bn-body">
                              <span className="bn-title">{node.title}</span>
                              <span className="bn-meta">
                                {ru.node.tier(node.tier)} · {ru.node.xp(node.xp)} · {nodeStateLabel(state)}
                              </span>
                            </span>
                            <span className="bn-go" aria-hidden="true">
                              →
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <p className="drawer-note">{drawerNote}</p>
                  <div className="drawer-cta">{drawerCta}</div>
                </div>
              ) : null}
            </aside>
          </div>

          <div className="map-caption">
            <div className="map-legend" aria-label={ru.branch.legend}>
              <span>
                <i style={{ '--dot': 'var(--ds-good)' } as CSSProperties} />
                {ru.home.legendStudied}
              </span>
              <span>
                <i style={{ '--dot': 'var(--ds-accent)' } as CSSProperties} />
                {ru.home.legendProgress}
              </span>
              <span>
                <i style={{ '--dot': 'var(--ds-faint)' } as CSSProperties} />
                {ru.home.legendLocked}
              </span>
            </div>
            <p className="map-note">{ru.home.mapNote}</p>
          </div>
        </div>
      </section>

      <NodePanel nodeId={selectedNodeId} onClose={handleCloseNode} onNavigate={handleOpenNode} />
    </>
  );
}
