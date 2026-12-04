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

interface BranchIconProps extends Omit<LucideProps, 'name'> {
  name?: string | null;
}

/** Иконка ветви по строке из БД. Неизвестное имя → Sparkles. */
export function BranchIcon({ name, ...props }: BranchIconProps) {
  const Icon = (name && ICONS[name.toLowerCase()]) || Sparkles;
  return <Icon aria-hidden="true" focusable="false" {...props} />;
}
