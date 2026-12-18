/** Chrome strings of the Learn menu (English). Lesson content lives in `content/<locale>/`. */
export const LOCALE = "en";

/** Words per minute used for the reading-time estimate of English text. */
export const READING_WPM = 200;

export const STR = {
  title: "Learn",
  subtitle: "A course from vectors to how a large language model works. Runs entirely on this server.",
  /** Overview credit line (covers both stages of the course). */
  credit: "Based on Smiley Learn (ParagonCorp): tracks A–C adapted, tracks D–W reproduced with permission.",
  /** Lesson footer credit by `lesson.source.mode`. */
  creditAdapted: "Adapted from Smiley Learn (ParagonCorp)",
  creditVerbatim: "From Smiley Learn (ParagonCorp), with small edits for LLMOps",
  comingLater: "Coming in a later update",
  searchPlaceholder: "Search lessons…",
  searchLabel: "Search lessons",
  start: "Start with A1",
  continue: "Continue",
  markComplete: "Mark as complete",
  markIncomplete: "Completed. Undo",
  resetProgress: "Reset progress",
  resetTitle: "Reset your progress?",
  resetBody: "Progress is stored in this browser only. Reset it?",
  figureError: "This figure did not render.",
  takeaways: "Key takeaways",
  checks: "Check your understanding",
  exercises: "Exercises",
  readings: "Further reading",
  tryIt: "Try it in LLMOps",
  before: "Before this",
  goals: "You will be able to",
} as const;
