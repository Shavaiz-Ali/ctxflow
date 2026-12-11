import {
  Activity,
  ArrowRight,
  BookOpen,
  Box,
  Cable,
  CodeXml,
  Database,
  FileText,
  House,
  Laptop,
  Layers3,
  LockKeyhole,
  Monitor,
  Puzzle,
  Settings,
  Shield,
  Sparkles,
  Terminal,
  TriangleAlert,
  Workflow,
  Zap,
} from "lucide-react";

const icons = {
  home: House,
  bolt: Zap,
  workflow: Workflow,
  layers: Layers3,
  cursor: Box,
  codex: Sparkles,
  claude: Sparkles,
  google: Sparkles,
  t3: Terminal,
  terminal: Terminal,
  settings: Settings,
  database: Database,
  variables: CodeXml,
  warning: TriangleAlert,
  activity: Activity,
  lock: LockKeyhole,
  monitor: Monitor,
  plug: Cable,
  book: BookOpen,
  puzzle: Puzzle,
  file: FileText,
  arrow: ArrowRight,
  laptop: Laptop,
  shield: Shield,
};

export function Icon({ name, size = 19 }: { name: string; size?: number }) {
  const Glyph = icons[name as keyof typeof icons] ?? FileText;
  return (
    <Glyph
      aria-hidden="true"
      className={`icon icon-${name}`}
      size={size}
      strokeWidth={1.9}
    />
  );
}
