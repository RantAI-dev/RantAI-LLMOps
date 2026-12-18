import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley a6; files: tutorlessons4.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) the A4 rule has one rate for every weight, but weights differ enormously in how big their gradients are, so one number is
 *     always too large for some and too small for the rest
 *  2) figure a6-optim (SGD, momentum, RMSProp, Adam from one start on one surface)
 *  3) the four rules differ in what they divide by: SGD by nothing (same step size everywhere); momentum keeps a running average of
 *     the gradient (valley: sideways cancels, downhill accumulates); RMSProp keeps a running average of each coordinate's squared
 *     gradient and divides by its square root, so a weight with small gradients still moves; Adam does both and adds a bias
 *     correction because both averages start at zero
 *  4) aside: AdamW is Adam with the weight decay applied directly to the weights instead of added into the gradient, because
 *     Adam's division would otherwise scale the decay differently for each weight; a one-line change that measurably helps large runs
 *  5) heading, the price: Adam keeps two numbers per weight; with the weights and gradients that is about four times the model's own
 *     size in memory before activations; hence full fine-tuning of a 7-billion-parameter model needs over 100 GB
 *  6) heading, the schedule; figure a6-schedule: the first steps are taken by a randomly initialised model whose gradient points
 *     nearly anywhere, so a big step is wasted at best; the last steps are polish, where a big step undoes work; warm up, then
 *     decay, and not to zero, because a model that stops moving stops improving
 * Smiley product references: lesson cross-references to D3 are replaced by a general statement; the sentence about "the course's
 * own trainer" in the figure caption is dropped (no such trainer here).
 */
const lesson: Lesson = {
  id: "a6",
  track: "a",
  title: "Optimisers and schedules",
  blurb:
    "At real scale plain gradient descent is rarely enough. What gets used is Adam, together with a warm-up phase and a cosine decay, and each of those is worth seeing at work.",
  keywords: ["sgd", "momentum", "rmsprop", "adam", "adamw", "learning rate", "schedule", "warmup", "cosine", "optimizer memory"],
  terms: ["weight-decay"],
  prereq: ["a4"],
  goals: [
    "Describe how SGD, momentum, RMSProp and Adam differ in what they average and what they divide by.",
    "Find the size of Adam's very first step, and explain why it comes out near the learning rate for any gradient.",
    "Estimate the memory that training with Adam needs, starting from the number of parameters.",
    "Give the learning rate for a chosen step of a schedule that warms up and then follows a cosine decay.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`In lesson 4 each step was the slope multiplied by the learning rate. That recipe uses one rate for the entire model, while gradients differ hugely in size from weight to weight. Whatever rate is picked will overshoot for some weights and barely move others.`,
    },
    { kind: "figure", id: "a6-optim" },
    {
      kind: "p",
      md: String.raw`What separates the four rules is what each one averages and what it divides its step by.

- **SGD** divides by nothing: each weight moves by the same multiple of its own gradient.
- **Momentum** follows a running average of the gradient instead of the latest value. In a narrow, elongated valley, the parts of the gradient pointing across it cancel out while those pointing along it accumulate, and loss surfaces tend to contain valleys of this kind.
- **RMSProp** keeps, for every coordinate, a running average of its *squared* gradient, then divides the step by the root of that. A weight with tiny gradients is thereby rescaled upwards and still makes progress.
- **Adam** uses both ideas together, plus a bias correction, since both of its averages start out at zero.`,
    },
    {
      kind: "callout",
      tone: "aside",
      title: "AdamW",
      md: String.raw`The optimiser behind most large language models is really AdamW. It alters just one thing: [[weight-decay|weight decay]] acts directly on the weights instead of being added to the gradient. That matters because Adam rescales the gradient separately for each weight, so a decay term placed inside it would be rescaled unevenly and no longer shrink every weight by the intended proportion. The fix is a single line, and it measurably improves large runs.`,
    },
    { kind: "h", id: "the-memory-price", text: "The memory price" },
    {
      kind: "p",
      md: String.raw`For every weight, Adam holds two additional numbers. Add the weights themselves and their gradients, and training occupies roughly four times the model's fp32 size in memory (16 bytes per parameter), before any activation has been stored. This is where the claim comes from that fully fine-tuning a model of 7 billion parameters takes upwards of 100 GB.`,
    },
    { kind: "h", id: "the-schedule", text: "The schedule" },
    { kind: "figure", id: "a6-schedule" },
    {
      kind: "p",
      md: String.raw`Early in a run the model has only just been initialised and its gradient points almost anywhere, so taking big steps then achieves little and may do harm. Late in a run the work is fine adjustment, and a big step would wreck it. Hence the shape: ramp up, then ease down, but stop short of zero, since a model that no longer moves no longer improves.`,
    },
  ],
  takeaways: [
    "One shared learning rate overshoots for some weights and stalls others; adaptive methods adjust it weight by weight.",
    "Adam tracks a running mean of the gradient and another of its square, and corrects both for starting from zero.",
    "AdamW lets the weight decay act on the weights themselves, bypassing Adam's per-weight rescaling.",
    "Stored in fp32, the weights, the gradients and Adam's two running averages add up to 16 bytes for each parameter, activations excluded.",
    "Ramp the rate up, then bring it down, without letting it reach zero.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "Compared with momentum, Adam needs roughly double the optimiser memory. Why?",
      options: [
        {
          md: "For each weight it stores two running averages, one of the gradient and one of its square",
          correct: true,
          why: "Momentum stores a single one. That second array, one entry per parameter, is a genuine expense at scale and helps explain why fine-tuning memory is often quoted at several times the size of the model.",
        },
        {
          md: "It keeps the weights in a higher numerical precision",
          why: "Mixed-precision training does hold a full-precision master copy, yet that is an independent choice, unrelated to which optimiser is used.",
        },
        {
          md: "It retains a copy of the entire batch",
          why: "No optimiser does that. The forward and backward passes consume the batch.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "Which one modification makes AdamW out of Adam?",
      options: [
        {
          md: "Decay is taken off the weights themselves, not fed through the gradient",
          correct: true,
          why: "Put into the gradient, the decay would be divided by each weight's $\\sqrt{\\hat v}$ along with everything else, and weights with large gradients would barely decay. Separating it means decay has the same meaning for every weight.",
        },
        {
          md: "It adds a third running average to smooth the steps",
          why: "It still has two averages only, so the memory cost matches Adam's.",
        },
        {
          md: "It begins with a small learning rate and raises it gradually",
          why: "Warm-up is part of the schedule and works with any optimiser; the W does not stand for it.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Adam is run with $\beta_1 = 0.9$, $\beta_2 = 0.999$, $\epsilon = 10^{-8}$ and learning rate 0.001. On its first update, one weight has gradient 0.05. What is the size of the update?`,
      answer: { type: "number", value: 0.001, tol: 0, abs: 0.00001 },
      hint: String.raw`After the bias correction, $\hat m = g$ and $\hat v = g^2$ on the first step.`,
      solution: String.raw`With $\hat m = 0.05$ and $\sqrt{\hat v} = 0.05$ the update is $0.001 \times 0.05 / (0.05 + 10^{-8}) \approx 0.001$. Whatever the scale of the gradient, 50 or 0.00005 included, the first update is about as large as the learning rate.`,
    },
    {
      id: "e2",
      prompt: String.raw`Fully fine-tuning a model with 7 billion parameters means storing, in fp32, its weights, its gradients and both of Adam's running averages. How much memory do these take, leaving activations aside? Use 1 GB = $10^9$ bytes.`,
      answer: { type: "number", value: 112, tol: 0, abs: 0.5, unit: "GB" },
      hint: "That is four arrays of 4 bytes for each parameter.",
      solution: String.raw`Each parameter costs $4 \times 4 = 16$ bytes, so $16 \times 7 \times 10^9 = 1.12 \times 10^{11}$ bytes, i.e. 112 GB. The weights alone are 28 GB, so this is the factor of four from the text, and it is why a 7B fine-tune of this kind needs over 100 GB.`,
    },
    {
      id: "e3",
      prompt: String.raw`The figure draws $\eta(s) = \eta_{peak} \cdot \min(1, s/w) \cdot \big(0.9 \cdot \tfrac12(1 + \cos(\pi s / S)) + 0.1\big)$. Take a peak of 0.006, a warm-up of $w = 40$ steps and a run of $S = 2600$ steps. What rate does it give at step 1300?`,
      answer: { type: "number", value: 0.0033, tol: 0, abs: 0.00005 },
      hint: String.raw`By step 1300 the warm-up is over, and the run is exactly half done, which makes $\cos(\pi s/S) = 0$.`,
      solution: String.raw`The warm-up factor is $\min(1, 1300/40) = 1$. Since $\cos(\pi/2) = 0$, the half-cosine term is $\tfrac12(1 + 0) = 0.5$, and the bracket is $0.9 \times 0.5 + 0.1 = 0.55$. The rate is therefore $0.006 \times 0.55 = 0.0033$. The $0.1$ in the bracket is a floor that keeps the rate from reaching zero.`,
    },
  ],
  readings: [
    {
      title: "Adam: a method for stochastic optimization",
      authors: "Kingma, Ba",
      year: 2015,
      url: "https://arxiv.org/abs/1412.6980",
      why: "Derives the pair of running averages and the bias correction, and shows why the opening step is close to the learning rate in size.",
    },
    {
      title: "Decoupled weight decay regularization",
      authors: "Loshchilov, Hutter",
      year: 2019,
      url: "https://arxiv.org/abs/1711.05101",
      why: "Introduces AdamW, and explains how an L2 penalty and true weight decay part company once Adam is involved.",
    },
    {
      title: "SGDR: stochastic gradient descent with warm restarts",
      authors: "Loshchilov, Hutter",
      year: 2017,
      url: "https://arxiv.org/abs/1608.03983",
      why: "The origin of the cosine schedule.",
    },
    {
      title: "Accurate, large minibatch SGD: training ImageNet in 1 hour",
      authors: "Goyal et al.",
      year: 2017,
      url: "https://arxiv.org/abs/1706.02677",
      why: "A measured case for warm-up: large early steps taken by an untrained model do damage.",
    },
  ],
  tryIt: {
    text: "The Fine-tune page lets you set the learning rate for a run under its advanced options, and its compare view overlays the loss curves of finished runs.",
    href: "/finetune",
    label: "Open Fine-tune",
  },
  source: { smileyId: "a6", files: ["tutorlessons4.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
