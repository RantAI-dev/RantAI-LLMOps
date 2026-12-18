import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c7; files: tutorlessons2.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) the stream is a sum that keeps growing, but each block's matrices were trained for inputs of a certain scale, so a scale
 *     reset is needed
 *  2) figure c7-norm; RMSNorm: divide a position's vector by its own root-mean-square, then multiply by one learned gain per
 *     dimension; LayerNorm minus the mean subtraction
 *  3) heading, before and not after: normalise the input of each half-block and leave the residual path an unbroken sum; this is
 *     what lets gradients reach layer one; the 2017 design normalised after and needed a careful warm-up
 *  4) heading, the whole block in order: x = x + Attention(RMSNorm(x)); x = x + MLP(RMSNorm(x)); repeated per block, while the
 *     embedding, final norm and output head happen once
 * exercises (meta): RMSNorm of a 2-vector, LayerNorm of a 3-vector, count of norm gains of a real model. Ours: RMSNorm of a
 * 4-vector with rms 3, the count of norm gains in the micro model, the length of a normalised 32-vector.
 * Facts about our own model are from src/modules/learn/lib/micro.ts (RMSNorm eps 1e-5, pre-norm, dim 32, 2 blocks, no biases).
 * Smiley product references are dropped.
 */
const lesson: Lesson = {
  id: "c7",
  track: "c",
  title: "Normalisation, and the block assembled",
  blurb: "RMSNorm puts each block's input back on a standard scale. Placed before attention and before the MLP, it leaves the residual path a plain sum, and the whole block fits in two lines.",
  keywords: ["rmsnorm", "layernorm", "pre-norm", "post-norm", "normalisation", "transformer block", "gain"],
  terms: ["rmsnorm"],
  prereq: ["c6"],
  goals: [
    "Normalise a vector with RMSNorm by hand, and say how layer norm differs.",
    "Explain why normalising each block's input, and not the stream itself, helps deep stacks train.",
    "Write one transformer block as two lines and count the learned norm gains of the micro model.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`The last lesson ended with a stream that only ever has things added to it. Over many blocks that sum can drift far from the scale it started at, and some positions can end up with much bigger vectors than others. The matrices inside a block were fitted to inputs of one typical size, so each block would like to look at the stream after its scale has been reset. That is the job of a [[normalisation|normalisation layer]].`,
    },
    { kind: "h", id: "rmsnorm", text: "RMSNorm" },
    {
      kind: "p",
      md: String.raw`Our model uses [[rmsnorm|RMSNorm]]. For a vector $x$ with $d$ entries it computes one number, the **root mean square**, and divides the whole vector by it, then multiplies each entry by a learned gain:

$$y_i = g_i \cdot \frac{x_i}{\sqrt{\tfrac{1}{d}\sum_{j} x_j^{2} + \epsilon}}$$

The $\epsilon$ is a tiny constant (here $10^{-5}$) that stops a division by zero. Take $x = (0, 3, 4, 0)$. The mean of the squares is $(0 + 9 + 16 + 0)/4 = 6.25$, so the root mean square is $2.5$, and with all gains at 1 the result is $(0,\ 1.2,\ 1.6,\ 0)$. Its mean square is now exactly 1.`,
    },
    { kind: "figure", id: "c7-norm" },
    {
      kind: "p",
      md: String.raw`Edit the numbers in the figure and watch what stays and what changes. The *direction* of the vector stays the same: each entry is divided by the same number, so the ratios between entries are untouched. What changes is the size. Multiply the input by 10, as the button does, or by 1000, and the output is the same (apart from the $\epsilon$), which is exactly what a scale reset should do. The length of a normalised $d$-vector with gains of 1 is $\sqrt{d}$, since its mean square is 1; in our model that is $\sqrt{32} \approx 5.66$.`,
    },
    {
      kind: "p",
      md: String.raw`Layer norm, the older form, does one more thing first: it subtracts the mean of the entries and then divides by their standard deviation, and it also adds a learned bias. RMSNorm leaves out both the mean subtraction and the bias. That makes it a little cheaper, and reported results find that it works as well. Our model has no biases anywhere, so the only learned numbers in a norm are its 32 gains.`,
    },
    { kind: "h", id: "before-not-after", text: "Before, not after" },
    {
      kind: "p",
      md: String.raw`Where to put the norm matters. Call the sub-layer $f$ (attention or the MLP). One option is to add first and normalise the sum, which is how the original 2017 transformer did it (post-norm). The other is to normalise only the copy that goes into $f$ and add the result to the untouched stream (pre-norm), which is what almost all recent models do, ours included:

$$\text{post-norm: } x_{\text{out}} = \operatorname{norm}\big(x + f(x)\big) \qquad\qquad \text{pre-norm: } x_{\text{out}} = x + f\big(\operatorname{norm}(x)\big)$$`,
    },
    {
      kind: "p",
      md: String.raw`In the pre-norm form, the derivative of $x_{\text{out}}$ with respect to $x$ is the identity plus a term from $f$. The identity part means the gradient from the output reaches every earlier layer along the plain sum of the stream, without passing through a norm on the way. In post-norm, every layer's output goes through a norm, so there is no such clean route, and deep post-norm models are usually trained with a gentle warm-up of the learning rate to stay stable. Pre-norm is a large part of why stacks tens of layers deep train without much fuss.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "Why there is one more norm at the end",
      md: String.raw`In a pre-norm model the stream itself is never normalised on its own path, so after the last block it can be at any scale. A final RMSNorm puts it on the standard scale just before the output matrix turns it into scores.`,
    },
    { kind: "h", id: "the-whole-block", text: "The whole block, in order" },
    {
      kind: "p",
      md: String.raw`Now every piece is on the table, and one block is two lines:

$$\begin{aligned} x &\leftarrow x + \operatorname{Attention}\big(\operatorname{RMSNorm}(x)\big) \\ x &\leftarrow x + \operatorname{MLP}\big(\operatorname{RMSNorm}(x)\big) \end{aligned}$$

Inside Attention, queries and keys are rotated with RoPE as in lesson c5, the heads are mixed by the output matrix, and the MLP is the gated one from lesson c6. Each RMSNorm has its own 32 gains, so one block has 64 and the micro model's two blocks have 128. Add the final norm and the model has $2 \times 2 + 1 = 5$ norms and 160 learned gains in all, a tiny fraction of its 22,048 parameters.`,
    },
    {
      kind: "p",
      md: String.raw`Repeat the two lines once per block: twice for our model, a few dozen times for large ones. Everything else happens once: the embedding lookup at the start, the final norm, and the output matrix at the end. The next lesson steps through exactly that.`,
    },
  ],
  takeaways: [
    "Blocks keep adding to the stream, so each block normalises what it reads.",
    "RMSNorm divides by the root mean square, then scales each entry by its own learned gain. It keeps the direction and resets the size; layer norm also subtracts the mean.",
    "Pre-norm normalises only the input of attention and the MLP and leaves the residual path a plain sum, which lets gradients reach the earliest layers.",
    "A block is $x \\leftarrow x + \\operatorname{Attention}(\\operatorname{RMSNorm}(x))$ followed by $x \\leftarrow x + \\operatorname{MLP}(\\operatorname{RMSNorm}(x))$.",
    "The micro model has 5 norms and 160 learned gains in all, and one final norm before the output matrix.",
  ],
  checks: [
    {
      id: "q1",
      prompt: String.raw`In $x \leftarrow x + \operatorname{Attention}(\operatorname{RMSNorm}(x))$, what is normalised?`,
      options: [
        {
          md: "Only the copy of the stream that is fed into attention",
          correct: true,
          why: "The norm sits inside the branch. What attention writes is added to the original, un-normalised stream, which is what keeps the residual path a plain sum.",
        },
        {
          md: "The stream after the addition",
          why: "That would be post-norm. In the pre-norm form the sum is left as it is.",
        },
        {
          md: "Only what attention writes, after it has been computed",
          why: "The norm is applied before attention, to its input, and not to its output.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "A vector goes through RMSNorm with gains of 1 (ignoring the tiny $\\epsilon$). If every entry of the input is first multiplied by 1000, how does the output change?",
      options: [
        {
          md: "It does not change",
          correct: true,
          why: "The root mean square grows by the same factor of 1000 and divides it away. Only the direction of the input survives.",
        },
        {
          md: "Every entry becomes 1000 times larger",
          why: "That would be a layer with no normalisation. The division by the root mean square cancels the factor.",
        },
        {
          md: "Every entry is clipped to at most 1",
          why: "Nothing is clipped: entries keep their ratios to each other and can exceed 1.",
        },
      ],
    },
    {
      id: "q3",
      prompt: "Why does a pre-norm model still have a norm after its last block?",
      options: [
        {
          md: "The stream is never normalised on its own path, so it needs a standard scale before the output matrix",
          correct: true,
          why: "Each block normalises only what it reads. After the last block the stream can be at any size, and the output scores depend on it.",
        },
        {
          md: "To make the output probabilities add up to 1",
          why: "That is the softmax, which comes after the scores are computed.",
        },
        {
          md: "To undo the earlier norms inside the blocks",
          why: "The norms inside the blocks never altered the stream, only the copies that were fed to attention and the MLP, so there is nothing to undo.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Apply RMSNorm with all gains 1 (ignore $\epsilon$) to $x = (-3,\ 1,\ 5,\ 1)$. What is the third entry of the result? Give it to 2 decimal places.`,
      answer: { type: "number", value: 1.66667, tol: 0.01 },
      hint: String.raw`First the mean of the squares, then its square root.`,
      solution: String.raw`The squares are $9, 1, 25, 1$, with mean $36/4 = 9$, so the root mean square is $3$. The result is $(-1,\ 0.33,\ 1.67,\ 0.33)$ and the third entry is $5/3 \approx 1.67$.`,
    },
    {
      id: "e2",
      prompt: String.raw`The micro model has 2 blocks, each with two RMSNorms of width 32, plus one final RMSNorm of width 32. How many learned gains do its norms hold in total?`,
      answer: { type: "number", value: 160, tol: 0, abs: 0.5, unit: "gains" },
      hint: "Count the norms first, then multiply by the width.",
      solution: String.raw`$(2 \times 2 + 1) \times 32 = 5 \times 32 = 160$. That is less than 1 % of the model's 22,048 parameters.`,
    },
    {
      id: "e3",
      prompt: String.raw`After RMSNorm with gains of 1 (ignore $\epsilon$), what is the ordinary length $\sqrt{\sum_i y_i^2}$ of a 32-entry vector? Give it to 2 decimal places.`,
      answer: { type: "number", value: 5.65685, tol: 0.01 },
      hint: String.raw`The mean of the squared entries is exactly 1.`,
      solution: String.raw`The sum of the squares is $32 \times 1 = 32$, so the length is $\sqrt{32} \approx 5.66$. RMSNorm fixes the mean square, not the length, so the length depends on the width.`,
    },
  ],
  readings: [
    {
      title: "Layer Normalization",
      authors: "Ba, Kiros, Hinton",
      year: 2016,
      url: "https://arxiv.org/abs/1607.06450",
      why: "Normalising across the features of one example: the operation that RMSNorm simplifies.",
    },
    {
      title: "Root Mean Square Layer Normalization",
      authors: "Zhang, Sennrich",
      year: 2019,
      url: "https://arxiv.org/abs/1910.07467",
      why: "Dropping the mean subtraction, with measurements of what that saves and costs.",
    },
    {
      title: "On Layer Normalization in the Transformer Architecture",
      authors: "Xiong et al.",
      year: 2020,
      url: "https://arxiv.org/abs/2002.04745",
      why: "Compares the two placements and explains why the pre-norm form trains without the warm-up the post-norm form needs.",
    },
  ],
  source: { smileyId: "c7", files: ["tutorlessons2.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
