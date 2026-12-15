import { useEffect, useRef, type CSSProperties } from 'react';

interface Star {
  cx: number;
  cy: number;
  r: number;
  opacity: number;
  twinkle: number;
  delay: number;
}

interface Constellation {
  points: ReadonlyArray<readonly [number, number]>;
  delay: number;
}

function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const STARS: Star[] = (() => {
  const random = createRandom(19);
  return Array.from({ length: 150 }, () => ({
    cx: Number((random() * 1440).toFixed(1)),
    cy: Number((random() * 900).toFixed(1)),
    r: Number((0.45 + random() * 1.15).toFixed(2)),
    opacity: Number((0.22 + random() * 0.68).toFixed(2)),
    twinkle: Number((3.8 + random() * 5.2).toFixed(2)),
    delay: Number((random() * 7).toFixed(2)),
  }));
})();

const CONSTELLATIONS: Constellation[] = [
  { points: [[140, 168], [214, 134], [286, 182], [356, 146], [426, 196]], delay: 0.2 },
  { points: [[890, 142], [953, 112], [1018, 156], [1080, 128], [1146, 174], [1206, 148]], delay: 1.1 },
  { points: [[300, 712], [376, 676], [452, 724], [526, 690], [602, 738]], delay: 1.8 },
  { points: [[1030, 666], [1102, 704], [1172, 674], [1240, 716]], delay: 2.4 },
];

interface AtlasBackdropProps {
  soft?: boolean;
}

/**
 * «Астрономический атлас» — атмосферный фон Meridian.
 * Фиксированный слой: созвездия, звёзды, орбиты и туманности.
 * Анимации затухают при prefers-reduced-motion (см. meridian.css).
 */
export function AtlasBackdrop({ soft = false }: AtlasBackdropProps) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (soft) {
      root.style.setProperty('--mx', '0');
      root.style.setProperty('--my', '0');
      return;
    }
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    let frame = 0;
    let pointerX = 0;
    let pointerY = 0;

    const apply = () => {
      frame = 0;
      root.style.setProperty('--mx', pointerX.toFixed(3));
      root.style.setProperty('--my', pointerY.toFixed(3));
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      pointerX = (event.clientX / window.innerWidth - 0.5) * 2;
      pointerY = (event.clientY / window.innerHeight - 0.5) * 2;
      if (!frame) frame = window.requestAnimationFrame(apply);
    };

    const reset = () => {
      pointerX = 0;
      pointerY = 0;
      if (!frame) frame = window.requestAnimationFrame(apply);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerleave', reset);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerleave', reset);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [soft]);

  return (
    <div className={`atlas-backdrop${soft ? ' is-soft' : ''}`} ref={rootRef} aria-hidden="true">
      <span className="atlas-nebula n1" />
      <span className="atlas-nebula n2" />

      <div className="atlas-map">
        <svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
          <g className="atlas-orbits">
            <g className="atlas-orbit-spin">
              <ellipse cx="720" cy="450" rx="540" ry="330" transform="rotate(-10 720 450)" />
              <ellipse cx="720" cy="450" rx="390" ry="236" className="orbit-strong" transform="rotate(14 720 450)" />
              <ellipse cx="720" cy="450" rx="248" ry="154" transform="rotate(-18 720 450)" />
              <line className="meridian-line" x1="720" y1="50" x2="720" y2="850" />
              <line className="meridian-line" x1="160" y1="450" x2="1280" y2="450" />
            </g>

            <g className="atlas-satellite-orbit outer">
              <circle className="atlas-satellite" cx="720" cy="120" r="3.4" />
            </g>
            <g className="atlas-satellite-orbit inner">
              <circle className="atlas-satellite is-second" cx="720" cy="214" r="2.4" />
            </g>
          </g>

          <g>
            {STARS.map((star, index) => (
              <circle
                key={`star-${index}`}
                className="star"
                cx={star.cx}
                cy={star.cy}
                r={star.r}
                style={
                  {
                    opacity: star.opacity,
                    '--sd': `${star.twinkle}s`,
                    '--d': `${star.delay}s`,
                  } as CSSProperties
                }
              />
            ))}
          </g>

          <g>
            {CONSTELLATIONS.map((constellation, index) => (
              <g key={`constellation-${index}`}>
                <polyline
                  className="constellation-line"
                  points={constellation.points.map(([x, y]) => `${x},${y}`).join(' ')}
                  style={{ '--dd': `${constellation.delay}s` } as CSSProperties}
                />
                {constellation.points.map(([x, y], pointIndex) => (
                  <circle
                    key={`constellation-star-${index}-${pointIndex}`}
                    className="constellation-star"
                    cx={x}
                    cy={y}
                    r="2.6"
                  />
                ))}
              </g>
            ))}
          </g>
        </svg>
      </div>

      <span className="atlas-veil" />
      <span className="atlas-grain" />
    </div>
  );
}
