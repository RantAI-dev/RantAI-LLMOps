import { CheckCircle2, CircleAlert, CircleDashed, Loader2 } from "lucide-react";

export type StatusBadge = { label: string; tone: "ok" | "off" | "warn" | "busy"; icon: typeof CheckCircle2 };

/** The badge of a speech engine card for the phase its deployer reports (the same phases for recognition and text to speech). */
export function phaseBadge(phase: string | undefined): StatusBadge {
  switch (phase) {
    case "ready":
      return { label: "Ready", tone: "ok", icon: CheckCircle2 };
    case "pulling":
    case "starting":
      return { label: phase === "pulling" ? "Pulling image" : "Starting", tone: "busy", icon: Loader2 };
    case "failed":
      return { label: "Failed", tone: "warn", icon: CircleAlert };
    case "stopped":
      return { label: "Stopped", tone: "off", icon: CircleDashed };
    default:
      return { label: "Not deployed", tone: "off", icon: CircleDashed };
  }
}
