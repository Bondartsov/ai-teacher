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

export function relativeLuminance(color: string | null | undefined): number {
  const rgb = parseHex(safeColor(color)) ?? [232, 177, 92];
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Тёмный или светлый текст поверх цвета ветви. */
export function inkOn(color: string | null | undefined): string {
  return relativeLuminance(color) > 0.42 ? '#0b101b' : '#f2eee5';
}
