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
  Terminal,
  TriangleAlert,
  Workflow,
  Zap,
} from "lucide-react";
import Image from "next/image";

const icons = {
  home: House,
  bolt: Zap,
  workflow: Workflow,
  layers: Layers3,
  cursor: Box,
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

const providerLogos = {
  claude: "/integrations/claude-code.svg",
  codex: "/integrations/codex.svg",
  google: "/integrations/antigravity.svg",
};

export function Icon({
  name,
  size = 19,
  className,
}: {
  name: string;
  size?: number;
  className?: string;
}) {
  const classes = className
    ? `icon icon-${name} ${className}`
    : `icon icon-${name}`;
  const logo = providerLogos[name as keyof typeof providerLogos];
  if (typeof logo === "string") {
    return (
      <Image
        src={logo}
        width={size}
        height={size}
        alt=""
        unoptimized
        className={`${classes} integration-logo`}
      />
    );
  }

  const Glyph = icons[name as keyof typeof icons] ?? FileText;
  return (
    <Glyph
      aria-hidden="true"
      className={classes}
      size={size}
      strokeWidth={1.9}
    />
  );
}
