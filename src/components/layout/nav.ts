import {
  Activity,
  Boxes,
  Brain,
  Database,
  FlaskConical,
  GraduationCap,
  House,
  ListTodo,
  MessageSquareMore,
  Radio,
  ScrollText,
  Settings,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Extra words the header search matches (old menu names, the tabs inside the page). */
  keywords?: string[];
};

export type NavGroup = { id: string; label: string | null; items: NavItem[] };

/**
 * The sidebar, in the order of the work: get a model and data, train, evaluate, try it, put it in service,
 * then watch it. Older menus live on as tabs (Hub → Models/Datasets, Generations → Evaluate, Compute →
 * Deploy) and their routes redirect there (next.config.ts).
 */
export function navGroups({ duo }: { duo: boolean }): NavGroup[] {
  const groups: NavGroup[] = [
    {
      id: "home",
      label: null,
      items: [{ label: "Dashboard", href: "/dashboard", icon: House }],
    },
    {
      id: "build",
      label: "Build",
      items: [
        {
          label: "Models",
          href: "/models",
          icon: Boxes,
          keywords: ["hub", "hugging face", "registry", "download"],
        },
        {
          label: "Datasets",
          href: "/datasets",
          icon: Database,
          keywords: ["hub", "hugging face", "upload", "data"],
        },
        {
          label: "Fine-tune",
          href: "/finetune",
          icon: Sparkles,
          keywords: ["train", "lora", "sweep", "workflows", "whisper", "speech", "tts", "text to speech", "voice"],
        },
        {
          label: "Evaluate",
          href: "/evals",
          icon: FlaskConical,
          keywords: [
            "evals",
            "benchmark",
            "grounding",
            "classification",
            "generations",
            "side-by-side",
            "compare",
          ],
        },
        {
          label: "Prompts",
          href: "/prompts",
          icon: ScrollText,
          keywords: ["system prompt", "template"],
        },
      ],
    },
    {
      id: "run",
      label: "Run",
      items: [
        {
          label: "Playground",
          href: "/playground",
          icon: MessageSquareMore,
          keywords: ["chat", "interact", "speech", "transcribe", "voice", "microphone", "tts", "text to speech", "speak"],
        },
        {
          label: "Deploy",
          href: "/deploy",
          icon: Radio,
          keywords: [
            "deployments",
            "serve",
            "engines",
            "adapters",
            "api keys",
            "gateway",
            "compute",
            "gpu",
            "hardware",
            "edge",
            "cpu",
            "peregrine",
            "benchmark",
            "edge machines",
            "speech",
            "asr",
            "whisper",
            "transcribe",
            "tts",
            "text to speech",
            "voice",
          ],
        },
      ],
    },
    {
      id: "monitor",
      label: "Monitor",
      items: [
        {
          label: "Jobs",
          href: "/jobs",
          icon: ListTodo,
          keywords: ["tasks", "logs", "training runs"],
        },
        {
          label: "Monitoring",
          href: "/monitoring",
          icon: Activity,
          keywords: ["traces", "requests", "latency", "usage"],
        },
      ],
    },
  ];
  if (duo) {
    groups.push({
      id: "apps",
      label: "Apps",
      items: [
        {
          label: "Semantic Duo",
          href: "/duo",
          icon: Brain,
          keywords: ["duo", "system 1", "system 2", "rooms", "knowledge"],
        },
      ],
    });
  }
  return groups;
}

/** The course on how neural networks and language models work. A resource, not a step of the workflow, so it is pinned above Settings. */
export const LEARN_NAV: NavItem = {
  label: "Learn",
  href: "/learn",
  icon: GraduationCap,
  keywords: [
    "course",
    "tutorial",
    "lessons",
    "neural network",
    "attention",
    "transformer",
    "tokens",
    "embeddings",
    "backpropagation",
    "how llms work",
  ],
};

/** App-wide settings, pinned to the bottom of the sidebar. */
export const SETTINGS_NAV: NavItem = {
  label: "Settings",
  href: "/settings",
  icon: Settings,
  keywords: ["token"],
};

/** Pages matching a header search: by name first, then by keyword. */
export function searchNav(groups: NavGroup[], query: string): NavItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const all = [...groups.flatMap((g) => g.items), LEARN_NAV, SETTINGS_NAV];
  const byName = all.filter((i) => i.label.toLowerCase().includes(q));
  const byKeyword = all.filter(
    (i) => !byName.includes(i) && i.keywords?.some((k) => k.includes(q)),
  );
  return [...byName, ...byKeyword];
}
