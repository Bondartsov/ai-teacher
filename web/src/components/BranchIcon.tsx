import {
  Atom,
  BarChart3,
  Bot,
  Brain,
  Briefcase,
  Camera,
  ChartNoAxesCombined,
  Cloud,
  Code2,
  Compass,
  Cpu,
  Database,
  GitBranch,
  Globe2,
  GraduationCap,
  Layers,
  MessageSquare,
  Music,
  Network,
  Palette,
  PenTool,
  Rocket,
  ShieldCheck,
  Sparkles,
  Terminal,
  TestTube2,
  Wrench,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  sparkles: Sparkles,
  code: Code2,
  'code-2': Code2,
  brain: Brain,
  database: Database,
  shield: ShieldCheck,
  'shield-check': ShieldCheck,
  palette: Palette,
  chart: BarChart3,
  'chart-bar': BarChart3,
  analytics: ChartNoAxesCombined,
  globe: Globe2,
  terminal: Terminal,
  bot: Bot,
  cloud: Cloud,
  wrench: Wrench,
  book: GraduationCap,
  compass: Compass,
  'git-branch': GitBranch,
  cpu: Cpu,
  network: Network,
  rocket: Rocket,
  layers: Layers,
  atom: Atom,
  music: Music,
  camera: Camera,
  'pen-tool': PenTool,
  test: TestTube2,
  'test-tube': TestTube2,
  briefcase: Briefcase,
  message: MessageSquare,
  'message-square': MessageSquare,
  graduation: GraduationCap,
};

/**
 * Детектор эмодзи. Unicode property escapes конструируются через `new RegExp`
 * в try/catch: в движках без поддержки `\p{...}` литерал упал бы на парсинге,
 * поэтому fallback — «есть не-ASCII символ».
 */
let emojiRegex: RegExp;
try {
  emojiRegex = new RegExp('[\\p{Extended_Pictographic}\\uFE0F\\u200D\\u20E3]', 'u');
} catch {
  emojiRegex = /[^\x00-\x7F]/;
}

/** Возвращает true, если строка (после trim) содержит эмодзи-символ. */
function isEmojiIcon(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && emojiRegex.test(trimmed);
}

interface BranchIconProps extends Omit<LucideProps, 'name'> {
  name?: string | null;
}

/** Иконка ветви по строке из БД: эмодзи — текстом, lucide-имя — SVG, иначе Sparkles. */
export function BranchIcon({ name, ...props }: BranchIconProps) {
  const trimmed = name?.trim() ?? '';

  if (trimmed && isEmojiIcon(trimmed)) {
    const { className, style, size } = props;
    // `focusable` — SVG-атрибут; на span его нет в типах HTML, но оставляем для
    // единообразия с lucide-веткой (в DOM уходит как есть).
    const focusableAttr = { focusable: 'false' } as React.HTMLAttributes<HTMLSpanElement>;
    return (
      <span
        aria-hidden="true"
        {...focusableAttr}
        className={className}
        style={{ fontSize: size ?? '1em', lineHeight: 1, ...(style ?? {}) }}
      >
        {trimmed}
      </span>
    );
  }

  // hasOwnProperty отсекает '__proto__'/'constructor' — иначе вернётся
  // не-Lucide объект/функция и рендер сломается.
  const key = trimmed.toLowerCase();
  const Icon =
    trimmed !== '' && Object.prototype.hasOwnProperty.call(ICONS, key)
      ? ICONS[key]
      : Sparkles;
  return <Icon aria-hidden="true" focusable="false" {...props} />;
}
