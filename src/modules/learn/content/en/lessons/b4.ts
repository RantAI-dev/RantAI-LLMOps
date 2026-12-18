import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley b4; files: tutorlessons4.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) a transformer gets a sequence of positions and produces a distribution for the next one; no state is carried between calls;
 *     when a chat app seems to remember five turns ago, all five turns are sent again every time
 *  2) figure b4-window (window, model width; attention's share of per-token cost and the cache's memory against the window)
 *  3) two consequences: attention's work grows with the square of the length (every position scores every earlier one), a small
 *     part of a token's cost at short context and most of it at long context; the cache grows linearly and at some length rivals
 *     the weights
 *  4) heading, what happens at the edge: when it no longer fits the oldest turns are dropped, system prompt kept, and the model is
 *     not told; it does not experience forgetting, it never sees what was removed and answers confidently about a conversation it
 *     no longer has
 *  5) note (product): the app shows the window's occupancy in its chat strip; replaced by what the Playground really does
 *  6) warning: a larger advertised window is not a usable one; a model trained on short text and extended by stretching position
 *     frequencies accepts 100k tokens and attends to the middle poorly; only a measurement on your own task tells
 * exercises (meta): T(T+1)/2 scores for T = 8192 = 33,558,528; attention share n/(6d+n) at d = 2560, n = 8192 = 0.348; KV cache of
 * 36 layers, 8 key-value heads of width 128, 2 bytes, 8192 tokens = 1.208 GB
 * Facts (unverified offline): the cost model (dense work 2*12*d^2*L per token plus attention 4*L*d*n) is the one used by the
 * original figure and is stated in the lesson as a model, not a measurement; layers, heads and width are those of a 4-billion
 * parameter open model (Qwen3-4B), kept as plain numbers.
 */
const lesson: Lesson = {
  id: "b4",
  track: "b",
  title: "The window, and what falls out of it",
  blurb: "A model takes in a fixed number of positions and retains nothing beyond them. What passes for memory is just the conversation sent over again.",
  keywords: ["context window", "truncation", "long context", "kv cache", "attention cost", "quadratic", "lost in the middle"],
  terms: ["context-window", "kv-cache"],
  prereq: ["b1", "b3"],
  goals: [
    "Count how many attention scores a causal model produces across a window.",
    "Calculate attention's share of the per-token work as the window grows, using the figure's cost model.",
    "Work out the size of a key-value cache from the layer count, the key-value heads, the head width and the length.",
    "Describe what the model goes through when old turns are cut.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`A transformer is handed a sequence of positions and returns a distribution over what comes next. Nothing survives from one call to the following one. If a chat program appears to recall your message from five turns back, the truth is that all five turns were transmitted again, complete, with this request. Attention, the step that lets each position look back at the earlier ones, is the subject of track C, and here only its cost matters.`,
    },
    { kind: "figure", id: "b4-window" },
    {
      kind: "p",
      md: String.raw`Two consequences follow, and together they explain why long contexts are difficult:

- **The work of attention rises with the square of the length**, because each position scores all the positions before it. With a short context that is a minor part of a token's cost, and with a long one it becomes the bulk.
- **The [[kv-cache|cache]] rises along a straight line**, and beyond a certain length it occupies as much memory as the weights do.`,
    },
    { kind: "h", id: "what-happens-at-the-edge", text: "What happens at the edge" },
    {
      kind: "p",
      md: String.raw`Once the conversation outgrows the [[context-window|window]], part of it must be removed. Typically the oldest turns are discarded while the system prompt stays, and nobody informs the model. It has no sense of forgetting. What was cut never reaches it, and it carries on answering, entirely sure of itself, about a conversation it can no longer see.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "What the Playground does with long inputs",
      md: String.raw`Documents attached in the Playground are fitted into the selected model's context, and the chat states whatever had to be cut instead of discarding it silently. Notice the contrast: the program announcing a cut is doing something extra on your behalf, which the model on its own would never do.`,
    },
    {
      kind: "callout",
      tone: "warn",
      title: "An advertised window is not a usable one",
      md: String.raw`Take a model trained largely on short passages and then stretched to a longer window by rescaling its position frequencies. It will accept a hundred thousand tokens, and it may still handle the central stretch badly. Testing on your own task is the only way to find out.`,
    },
  ],
  takeaways: [
    "Nothing persists between calls, and apparent memory is the conversation resent on every turn.",
    "The work of attention grows as the length squared, while the cache grows in direct proportion.",
    "On overflow the oldest turns are cut and the model receives no notice.",
    "A window figure on a model card states what is accepted and not how well its middle is read, which only a test on your task shows.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "A chat has run beyond the model's window, so its earliest turns were removed. What does the model go through?",
      options: [
        {
          md: "Nothing at all: it receives a shorter chat and cannot tell that anything is absent",
          correct: true,
          why: "A removed token leaves no mark behind. This is why a long chat may begin to disagree with what it said earlier, and do it with total confidence.",
        },
        {
          md: "An error that the application deals with",
          why: "No error is raised. The cutting is done before the model is invoked.",
        },
        {
          md: "A summary of all that was removed",
          why: "Only when the application took the trouble to write one, and even then the model reads it as ordinary text and not as a memory.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "A model card lists a window of 128k tokens. What is actually promised?",
      options: [
        {
          md: "Just that 128k tokens are accepted; how well they are read is another matter",
          correct: true,
          why: "A window extended after training takes long input and can still attend badly to the middle of it. Accepting input and using it well are separate claims.",
        },
        {
          md: "That whatever lies in those 128k tokens is recalled equally well",
          why: "Long-context recall tests repeatedly find the central part of the window read worse than either end.",
        },
        {
          md: "That the model keeps your previous conversations, as many as fit in 128k tokens",
          why: "Nothing is remembered between calls. The window caps what one call can carry.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Consider a causal model with a window of 8,192 tokens, where every position scores itself and all earlier ones. For one head in one layer, how many scores does that make?`,
      answer: { type: "number", value: 33558528, tol: 0, abs: 0.5, unit: "scores" },
      hint: String.raw`$1 + 2 + \dots + T = T(T+1)/2$.`,
      solution: String.raw`$8192 \times 8193 / 2 = 33{,}558{,}528$. That is slightly above half of the full square, $8192^2 \approx 67$ million, because the mask cuts off the upper triangle.`,
    },
    {
      id: "e2",
      prompt: String.raw`In the figure, decoding one token costs dense work $2 \cdot 12 d^2 L$ plus attention work $4 L d n$, with width $d$, $L$ layers and $n$ tokens in the window, which makes attention's fraction $n / (6d + n)$. Evaluate that fraction for $d = 2560$ and $n = 8192$, to 3 decimal places.`,
      answer: { type: "number", value: 0.34783, tol: 0, abs: 0.0006 },
      hint: String.raw`Divide $4Ldn$ by $24d^2L + 4Ldn$, in which $L$ and one factor of $d$ drop out.`,
      solution: String.raw`$6 \times 2560 = 15{,}360$, and $8192 / (15{,}360 + 8{,}192) = 8192 / 23{,}552 \approx 0.348$, about 35 % of the work. Put in 128k tokens, which is $131{,}072 / 146{,}432$, and the formula gives about 90 % (89.5 %).`,
    },
    {
      id: "e3",
      prompt: String.raw`Per token, a model keeps one key and one value in each of 36 layers, using 8 key-value heads of width 128 and 2 bytes per number. For a window of 8,192 tokens, how big is the cache? Answer in GB ($10^9$ bytes) with 2 decimal places.`,
      answer: { type: "number", value: 1.20796, tol: 0, abs: 0.006, unit: "GB" },
      hint: String.raw`$2\,(K, V) \times 36 \times 8 \times 128 \times 2 \text{ bytes} \times 8192$.`,
      solution: String.raw`Per token that is $2 \times 36 \times 8 \times 128 \times 2 = 147{,}456$ bytes, and over 8,192 tokens $1{,}207{,}959{,}552$ bytes, about 1.21 GB. The growth is linear in the length, so 32k tokens would take roughly 4.8 GB.`,
    },
  ],
  readings: [
    {
      title: "Lost in the middle: how language models use long contexts",
      authors: "Liu et al.",
      year: 2023,
      url: "https://arxiv.org/abs/2307.03172",
      why: "The measurement behind the warning: recall is strongest near the start and end of the window and weakest in the middle.",
    },
    {
      title: "RULER: what's the real context size of your long-context language models?",
      authors: "Hsieh et al.",
      year: 2024,
      url: "https://arxiv.org/abs/2404.06654",
      why: "The advertised window set against the effective one, measured on many models.",
    },
    {
      title: "YaRN: efficient context window extension of large language models",
      authors: "Peng, Quesnelle, Fan, Shippole",
      year: 2023,
      url: "https://arxiv.org/abs/2309.00071",
      why: "How a window is stretched after training by rescaling rotary position frequencies, and what that costs.",
    },
  ],
  tryIt: {
    text: "Attach a long document in the Playground and watch it being fitted into the selected model's context, with the chat saying how much had to go.",
    href: "/playground",
    label: "Open the Playground",
  },
  source: { smileyId: "b4", files: ["tutorlessons4.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
