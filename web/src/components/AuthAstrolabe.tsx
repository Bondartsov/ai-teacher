import type { CSSProperties } from 'react';

const CENTER = 260;
const NODE_RADIUS = 164;
const NODE_COUNT = 12;
const TICK_COUNT = 48;

interface OrbitNode {
  x: number;
  y: number;
}

const NODES: OrbitNode[] = Array.from({ length: NODE_COUNT }, (_, index) => {
  const angle = ((-90 + (360 / NODE_COUNT) * index) * Math.PI) / 180;
  return {
    x: Number((CENTER + Math.cos(angle) * NODE_RADIUS).toFixed(2)),
    y: Number((CENTER + Math.sin(angle) * NODE_RADIUS).toFixed(2)),
  };
});

const TICKS: Array<{ x1: number; y1: number; x2: number; y2: number }> = Array.from(
  { length: TICK_COUNT },
  (_, index) => {
    const angle = ((Math.PI * 2) / TICK_COUNT) * index;
    const outer = 232;
    const inner = index % 4 === 0 ? 219 : 225;
    return {
      x1: Number((CENTER + Math.cos(angle) * inner).toFixed(2)),
      y1: Number((CENTER + Math.sin(angle) * inner).toFixed(2)),
      x2: Number((CENTER + Math.cos(angle) * outer).toFixed(2)),
      y2: Number((CENTER + Math.sin(angle) * outer).toFixed(2)),
    };
  },
);

/**
 * «Астролябия Меридиана» — визуальный центр страницы авторизации.
 * 12 узлов по числу ветвей дерева, вращающиеся орбиты, пульсирующие связи
 * и центральная звезда. Вся анимация на CSS и затухает при reduced motion.
 */
export function AuthAstrolabe() {
  return (
    <svg
      className="auth-astrolabe"
      viewBox="0 0 520 520"
      role="presentation"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx={CENTER} cy={CENTER} r="246" className="auth-ring auth-ring--soft" />
      <circle cx={CENTER} cy={CENTER} r="232" className="auth-ring" />
      <circle cx={CENTER} cy={CENTER} r="222" className="auth-ring auth-ring--dash" />

      <g className="auth-astrolabe__spin auth-astrolabe__spin--slow">
        <ellipse
          cx={CENTER}
          cy={CENTER}
          rx="214"
          ry="126"
          className="auth-orbit"
          transform={`rotate(18 ${CENTER} ${CENTER})`}
        />
        <ellipse
          cx={CENTER}
          cy={CENTER}
          rx="190"
          ry="96"
          className="auth-orbit auth-orbit--strong"
          transform={`rotate(-34 ${CENTER} ${CENTER})`}
        />
        <circle cx={CENTER} cy={CENTER - 214} r="3.4" className="auth-satellite" />
        <circle cx={CENTER + 190} cy={CENTER} r="2.2" className="auth-satellite auth-satellite--soft" />
      </g>

      <g className="auth-astrolabe__spin auth-astrolabe__spin--reverse">
        <g className="auth-astrolabe__ticks">
          {TICKS.map((tick, index) => (
            <line
              key={`tick-${index}`}
              x1={tick.x1}
              y1={tick.y1}
              x2={tick.x2}
              y2={tick.y2}
              className="auth-astrolabe__tick"
            />
          ))}
        </g>
        <ellipse
          cx={CENTER}
          cy={CENTER}
          rx="150"
          ry="214"
          className="auth-orbit"
          transform={`rotate(12 ${CENTER} ${CENTER})`}
        />
        <circle cx={CENTER - 150} cy={CENTER} r="2.4" className="auth-satellite" />
      </g>

      <circle cx={CENTER} cy={CENTER} r="196" className="auth-ring auth-ring--soft" />
      <circle cx={CENTER} cy={CENTER} r="128" className="auth-ring auth-ring--dash" />

      {NODES.map((node, index) => {
        const dx = node.x - CENTER;
        const dy = node.y - CENTER;
        const length = Math.hypot(dx, dy) || 1;
        const startX = CENTER + (dx / length) * 82;
        const startY = CENTER + (dy / length) * 82;
        const endX = CENTER + (dx / length) * 144;
        const endY = CENTER + (dy / length) * 144;
        return (
          <g key={`node-${index}`}>
            <line
              x1={startX.toFixed(2)}
              y1={startY.toFixed(2)}
              x2={endX.toFixed(2)}
              y2={endY.toFixed(2)}
              className="auth-astrolabe__spoke"
              style={{ animationDelay: `${index * -0.6}s` } as CSSProperties}
            />
            <circle
              cx={node.x}
              cy={node.y}
              r="11"
              className="auth-astrolabe__node-halo"
              style={{ '--i': index } as CSSProperties}
            />
            <circle cx={node.x} cy={node.y} r="3.4" className="auth-astrolabe__node-core" />
          </g>
        );
      })}

      <g className="auth-astrolabe__core">
        <circle cx={CENTER} cy={CENTER} r="68" className="auth-ring auth-ring--soft" />
        <circle cx={CENTER} cy={CENTER} r="56" className="auth-astrolabe__core-halo" />
        <circle cx={CENTER} cy={CENTER} r="42" className="auth-astrolabe__core-ring" />
        <circle cx={CENTER} cy={CENTER} r="30" className="auth-ring auth-ring--dash" />
        <path
          d="M260 204l10.5 31.5L302 246l-31.5 10.5L260 288l-10.5-31.5L218 246l31.5-10.5Z"
          className="auth-astrolabe__core-star"
        />
      </g>
    </svg>
  );
}
