import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c6; files: tutorlessons2.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) a block adds to its input instead of replacing it: the state at a position is a running sum of the embedding plus every
 *     write so far
 *  2) figure c6-resid; the shared-whiteboard picture: each component reads, adds, nothing is erased
 *  3) heading, what the neurons do: attention moves information between positions, the feed-forward network works on one position
 *     alone and holds most of the parameters
 *  4) figure c6-mlp; three matrices (two read in parallel, one gates the other element by element, one writes back); a neuron is a
 *     read direction, a scalar firing strength and a write direction
 *  5) note: feed-forward matrices are about two thirds of the weights of a dense model
 * exercises (meta): feed-forward parameters per layer, over all layers, and neuron count of a real model from its shape. Ours: one
 * gated neuron computed by hand, parameters of a made-up model's MLPs, and the share of the micro model's own parameters in its MLPs.
 * Facts about our own model are from src/modules/learn/lib/micro.ts (ffn 64, dim 32, 2 layers, 22,048 parameters).
 * Smiley product references (weight-space lab, Slim, the Map view) and the deletion and steering claims are dropped.
 */
const lesson: Lesson = {
  id: "c6",
  track: "c",
  title: "The residual stream and the neurons",
  blurb: "A block does not rewrite the vector at a position, it adds to it. Attention adds a mix of other positions, the MLP adds a per-position update, and the running sum is the residual stream.",
  keywords: ["residual stream", "skip connection", "mlp", "feed-forward", "swiglu", "silu", "neuron", "gate"],
  terms: ["residual-stream", "mlp", "swiglu"],
  prereq: ["c5"],
  goals: [
    "Explain the residual stream: a running total that each block reads and adds a write to.",
    "Contrast what attention can see with what the MLP can see.",
    "Compute the output of one gated neuron, and the parameter count of a gated MLP.",
    "Read the two figures: the stream stage by stage, and the neurons of one layer on one sentence.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`So far a block has looked like a function: vector in, vector out. That is not how it is built. A block never replaces the vector at a position; it computes an update and **adds** it. Follow one position through the micro model and its vector is always a running total:

$$x_{\text{final}} = x_0 + a_1 + m_1 + a_2 + m_2$$

where $x_0$ is the word's embedding, $a_1$ and $m_1$ are what attention and the MLP of block 1 wrote, and $a_2$, $m_2$ are the same for block 2. This running total is the [[residual-stream|residual stream]].`,
    },
    { kind: "h", id: "a-running-total", text: "A running total" },
    { kind: "figure", id: "c6-resid" },
    {
      kind: "p",
      md: String.raw`The figure follows a word through every stage. It shows how big each addition is and, after each stage, the model's top guess for the next word if the output matrix were applied to the stream right there. The last row is the model's real prediction. The earlier rows are only a peek, because the stages in the middle were never trained to be read this way. Straight after the embedding the stream is just the word's own vector, and since the output matrix is the embedding matrix used backwards, reading it there mostly returns the current word itself, which is why the early rows echo the input. The prediction of the next word forms in the later rows. Try a few sentences, and see whether the guess changes at the attention adds, at the MLP adds, or mostly at one of them.`,
    },
    { kind: "h", id: "a-shared-whiteboard", text: "A shared whiteboard" },
    {
      kind: "p",
      md: String.raw`A good picture is a shared whiteboard. Each part reads whatever is on it, works out something to contribute and writes that on top. Nothing is overwritten, although a later part can write the opposite of an earlier one and cancel it. Two things follow. Whatever block 1 writes is still there for block 2 to read, so parts in different layers can cooperate without being wired together. And gradients have a direct route back: the sum passes the gradient to every term as it is.`,
    },
    { kind: "h", id: "what-attention-and-the-mlp-each-see", text: "What attention and the MLP each see" },
    {
      kind: "p",
      md: String.raw`There are two kinds of writer. [[attention|Attention]] is the only part that looks across positions: it is how a fact at word 3 can reach word 9. The [[mlp|MLP]] (multi-layer perceptron, also called the feed-forward network) is blind to its neighbours. It takes the vector at one position, transforms it, and writes the result back at that same position, once for every position in the sentence with the same weights.`,
    },
    {
      kind: "p",
      md: String.raw`Do not conclude that the MLP is the small part. In our model one attention layer holds four matrices of $32 \times 32$, which is 4,096 weights, and the MLP of that layer holds three matrices of $32 \times 64$, which is 6,144. Across both blocks the MLPs hold 12,288 of the model's 22,048 parameters. Larger models keep roughly this balance, with the MLP matrices making up the bigger share.`,
    },
    { kind: "h", id: "inside-the-mlp", text: "Inside the MLP" },
    {
      kind: "p",
      md: String.raw`Our MLP has three matrices and no biases. Two of them read the same normalised input $n$, and the third writes:

$$m = W_{\text{down}}\Big(\operatorname{silu}(W_{\text{gate}}\, n) \odot (W_{\text{up}}\, n)\Big), \qquad \operatorname{silu}(g) = g\,\sigma(g) = \frac{g}{1 + e^{-g}}$$

The $\odot$ means element-by-element multiplication, so the "gate" half decides how much of the "up" half gets through. This arrangement is called [[swiglu|SwiGLU]]. The middle layer has 64 entries, one per neuron. A [[neuron|neuron]] here is three things: a direction it reads (its weights in the gate and up matrices), a single number saying how strongly it fired, and a direction it writes (its weights in the down matrix) which is scaled by that number.`,
    },
    {
      kind: "p",
      md: String.raw`By hand, for one neuron: if its gate input is $1$, then $\operatorname{silu}(1) = 1/(1 + e^{-1}) \approx 0.731$. If its up input is $4$, the neuron fires with strength $0.731 \times 4 \approx 2.92$, and the down matrix adds $2.92$ times that neuron's write direction to the stream. If the gate input were $-4$ instead, $\operatorname{silu}(-4) \approx -0.072$, so the neuron is nearly switched off whatever the up input says.`,
    },
    { kind: "figure", id: "c6-mlp" },
    {
      kind: "p",
      md: String.raw`The strip shows, for each word of one sentence, how strongly each of the 64 neurons of the chosen layer fired. Switch layer and sentence and compare which words light up which neurons. Do not expect tidy labels: in a model this small a neuron can easily be involved in several things at once, and the figure is for looking at the pattern, not for naming each neuron.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "Where the name comes from",
      md: String.raw`SwiGLU combines Swish, another name for SiLU, with a GLU, a *gated linear unit*. A plain MLP has two matrices and an activation function in the middle, like the networks of track A. The gated version spends one extra matrix on the gate. Other gate functions exist, but the three-matrix shape is the part worth remembering.`,
    },
  ],
  takeaways: [
    "A block adds to the stream and does not replace it: a position's vector is the embedding plus every write so far.",
    "Because the stream is a sum, what an early block writes stays readable for later blocks, and gradients flow straight through it.",
    "Attention moves information between positions. The MLP works on one position at a time, with the same weights at every position.",
    "A gated (SwiGLU) MLP is $W_{\\text{down}}(\\operatorname{silu}(W_{\\text{gate}} n) \\odot W_{\\text{up}} n)$, with three matrices and no biases.",
    "A neuron is what it reads, how hard it fired and what it writes; in our model the MLPs hold 12,288 of the 22,048 parameters.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "Block 1's MLP adds something to the stream at one position. Can block 2's attention see that addition at the same position?",
      options: [
        {
          md: "Yes, because the stream is a sum and the write is still in it",
          correct: true,
          why: "Each block adds. Block 2 reads the sum of everything written before it, the MLP write of block 1 included, unless something has been written to cancel it.",
        },
        {
          md: "No, because block 2 only sees the output of block 1's attention",
          why: "It sees the whole stream. There is no separate channel for each component, only the running sum.",
        },
        {
          md: "Only if the MLP copies it to the next layer's input first",
          why: "No copying step exists. The addition itself is what carries every write forward.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "A fact from word 3 has to influence the prediction made at word 9. Which part of a block can carry it across?",
      options: [
        {
          md: "Attention, because it mixes values from different positions",
          correct: true,
          why: "Only attention reads other positions. The MLP sees one position's vector at a time.",
        },
        {
          md: "The MLP, because it holds the most parameters",
          why: "Size does not help: it is applied to each position separately and has no way to look at another one.",
        },
        {
          md: "The residual connection, because it carries the vector forward",
          why: "The residual connection carries a position's vector forward through the layers at the same position. It does not move anything between positions.",
        },
      ],
    },
    {
      id: "q3",
      prompt: "One neuron has a gate input of $-4$ and an up input of $3$. About what is its strength, before the down matrix?",
      options: [
        {
          md: "About $-0.22$, close to zero, so the neuron is nearly off",
          correct: true,
          why: "$\\operatorname{silu}(-4) \\approx -0.072$ and $-0.072 \\times 3 \\approx -0.22$. A strongly negative gate shuts the neuron down.",
        },
        {
          md: "$-12$, the product of the two inputs",
          why: "The gate input passes through silu before it multiplies, and silu turns $-4$ into about $-0.07$, not $-4$.",
        },
        {
          md: "$3$, because the up input passes unchanged",
          why: "The up input is multiplied by the gate's value, so a nearly closed gate lets almost none of it through.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`One neuron of a gated MLP has gate input $2$ and up input $3$. What is its firing strength $\operatorname{silu}(2) \times 3$? Give it to 2 decimal places.`,
      answer: { type: "number", value: 5.28478, tol: 0.01 },
      hint: String.raw`$\operatorname{silu}(2) = 2 / (1 + e^{-2})$, and $e^{-2} \approx 0.1353$.`,
      solution: String.raw`$\operatorname{silu}(2) = 2/1.1353 \approx 1.762$, and $1.762 \times 3 \approx 5.28$. The gate was open, so most of the up input came through, amplified.`,
    },
    {
      id: "e2",
      prompt: String.raw`A made-up model has width 512, a gated MLP with 1,408 neurons per layer (three matrices, no biases) and 24 layers. How many parameters are in all its MLPs?`,
      answer: { type: "number", value: 51904512, tol: 0.001, unit: "parameters" },
      hint: String.raw`Each matrix is $512 \times 1408$, and there are three per layer.`,
      solution: String.raw`$3 \times 512 \times 1408 = 2{,}162{,}688$ per layer, and $24 \times 2{,}162{,}688 = 51{,}904{,}512$, about 52 million.`,
    },
    {
      id: "e3",
      prompt: String.raw`The micro model has 22,048 parameters. Its two blocks each hold a gated MLP made of three $32 \times 64$ matrices. What percentage of all the parameters are in these MLPs? Give it to one decimal place.`,
      answer: { type: "number", value: 55.7329, tol: 0.01, unit: "%" },
      hint: String.raw`Count the MLP weights in both blocks, then divide by 22,048.`,
      solution: String.raw`Each MLP has $3 \times 32 \times 64 = 6144$ weights, so both have $12{,}288$. Then $12{,}288 / 22{,}048 \approx 0.557$, or 55.7 %. The rest is attention (8,192), the embedding (1,408) and the norm gains (160).`,
    },
  ],
  readings: [
    {
      title: "Deep Residual Learning for Image Recognition",
      authors: "He, Zhang, Ren, Sun",
      year: 2016,
      url: "https://arxiv.org/abs/1512.03385",
      why: "Where the idea of adding an update to the input, and not replacing it, was shown to let very deep networks train.",
    },
    {
      title: "GLU Variants Improve Transformer",
      authors: "Shazeer",
      year: 2020,
      url: "https://arxiv.org/abs/2002.05202",
      why: "The gated feed-forward layers, SwiGLU among them, compared with the plain two-matrix version.",
    },
    {
      title: "Transformer Feed-Forward Layers Are Key-Value Memories",
      authors: "Geva, Schuster, Berant, Levy",
      year: 2021,
      url: "https://arxiv.org/abs/2012.14913",
      why: "Evidence for treating MLP neurons as read directions that trigger on patterns and write directions that push predictions.",
    },
    {
      title: "A Mathematical Framework for Transformer Circuits",
      authors: "Elhage et al.",
      year: 2021,
      url: "https://transformer-circuits.pub/2021/framework/index.html",
      why: "The residual stream as a shared channel that every component reads from and writes to, developed in detail for small transformers.",
    },
  ],
  source: { smileyId: "c6", files: ["tutorlessons2.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
