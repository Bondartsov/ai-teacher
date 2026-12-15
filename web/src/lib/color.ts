/** Цветовые утилиты для ветвей: HEX из БД → rgba/контраст. */

const FALLBACK = '#e8b15c';

function parseHex(hex: string): [number, number, number] | null {
  const value = hex.trim().replace('#', '');
  if (value.length === 3) {
    const r = Number.parseInt(value[0] + value[0], 16);
    const g = Number.parseInt(value[1] + value[1], 16);
    const b = Number.parseInt(value[2] + value[2], 16);
    return Number.isNaN(r + g + b) ? null : [r, g, b];
  }
  if (value.length === 6) {
    const r = Number.parseInt(value.slice(0, 2), 16);
    const g = Number.parseInt(value.slice(2, 4), 16);
    const b = Number.parseInt(value.slice(4, 6), 16);
    return Number.isNaN(r + g + b) ? null : [r, g, b];
  }
  return null;
}

export function safeColor(color?: string | null): string {
  if (!color) return FALLBACK;
  return parseHex(color) ? color : FALLBACK;
}

export function withAlpha(color: string | null | undefined, alpha: number): string {
  const rgb = parseHex(safeColor(color));
  if (!rgb) return `rgba(232, 177, 92, ${alpha})`;
  const [r, g, b] = rgb;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
