import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c3; files: tutorlessons2.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) do for every position at once what the last lesson did for one: a square, row i = the weights position i puts on each j
 *  2) figure c3-matrix: the weight grid of one head, with the upper triangle empty
 *  3) heading, the mask is not an optimisation: hide the upper triangle before the softmax (scores set to minus infinity give
 *     weights of exactly zero and leave the normalisation); zeroing afterwards leaves rows summing to less than one and lets the
 *     future leak into the scale
 *  4) the mask makes training efficient: one pass over a long sentence yields one next-token prediction per position, each made
 *     honestly from only what came before; without it, a separate pass per position
 *  5) a second view of the same weights as arcs between words (here it is a tab of the same figure); in a ledger sentence the
 *     long arcs over the second half are the model finding the earlier list
 * exercises (meta): unmasked entries of a 1,000-token matrix = 500,500; masked row weight on itself = 0.731; the row sum after
 * zeroing wrongly = 0.317 (ours: masked entries of a 12-token matrix = 66, and a row with scores (0, 2, 4, 6): weight 0.867 and
 * wrong-way row sum 0.135)
 * check (meta): what sums to one in a causal matrix? (ours: the wrong-order mask, and what row 1 looks like)
 * Smiley product references (Explore, Weights) are dropped; the worked numbers and the wording are our own.
 */
const lesson: Lesson = {
  id: "c3",
  track: "c",
  title: "The attention matrix, and the causal mask",
  blurb: "All the queries against all the keys at once, in one square, and the triangle of it that has to stay empty.",
  keywords: ["attention matrix", "causal mask", "triangular", "softmax", "rows", "self-attention", "autoregressive"],
  terms: ["causal-mask"],
  prereq: ["c2"],
  goals: [
    "Read an attention matrix: row $i$ holds the weights position $i$ puts on the positions it may read.",
    "Work out a masked row by replacing future scores with $-\\infty$ and only then taking the softmax, and show what goes wrong if the future weights are zeroed afterwards.",
    "Count the entries a causal mask hides, and explain why the mask lets one run of the model give a fair prediction at every position.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`The last lesson scored one position against the others. Do the same for every position at the same time and the result is a square. Stack all the queries as the rows of a matrix $Q$ and all the keys as the rows of $K$. Then $QK^{\top}$ is a $T \times T$ table whose entry in row $i$, column $j$ is the score position $i$ gives position $j$. Run a softmax along each row and the table holds weights, and multiplying by the value matrix $V$ blends the values for every position in one step:

$$\operatorname{attention}(Q,K,V) = \operatorname{softmax}\!\left(\frac{QK^{\top}}{\sqrt{d}} + M\right) V, \qquad M_{ij} = \begin{cases} 0 & j \le i \\ -\infty & j > i \end{cases}$$

The matrix $M$ is the [[causal-mask|causal mask]]. It is why the figure below has an empty corner.`,
    },
    { kind: "figure", id: "c3-matrix" },
    {
      kind: "p",
      md: String.raw`Choose a sentence, a layer and a head. Each row is one word looking back, and the filled cells are the words it reads. Click a row to read out where its weight is largest and to see that the row sums to 1.00. The *Arrows* button draws the selected row's weights as arrows from that word to the earlier words it reads, which is often the easier way to see who points at whom. The first row is a one-word row: the first position has nothing before it, so all of its weight, 1.00, sits on itself.`,
    },
    { kind: "h", id: "why-a-triangle", text: "Why a triangle" },
    {
      kind: "p",
      md: String.raw`Training feeds the model a whole sentence and asks each position to predict the word that comes *next*. If position $i$ were allowed to read position $i+1$, the answer would be sitting in its keys and values, and the model would learn to copy it instead of predicting it. The mask enforces the rule of writing: **each position sees only itself and what came before**. That is why every square in this lesson is lower-triangular. A model trained with the mask can then be used to write, because at writing time the future truly does not exist yet.`,
    },
    { kind: "h", id: "hide-before-the-softmax", text: "Hide before the softmax" },
    {
      kind: "p",
      md: String.raw`The order of operations matters. Say position 3 of a four-word sentence has the scaled scores $(1, 3, 1, 4)$ against positions 1 to 4, where the fourth is a future position.

**Mask first.** Set the fourth score to $-\infty$. Since $e^{-\infty} = 0$, it contributes nothing to the sum. The softmax runs over $(1, 3, 1)$ and gives $(0.107, 0.787, 0.107)$, which adds to 1.

**Softmax first, then zero.** The softmax over all four gives $(0.034, 0.251, 0.034, 0.681)$. Zeroing the last leaves $(0.034, 0.251, 0.034)$, which adds to only 0.319. The missing 0.681 depends entirely on the future score, so the size of the weights that remain still carries information about a word that should be hidden. A big future score shrinks the whole row.

If you then rescale the row to add to 1 you recover $(0.107, 0.787, 0.107)$, the very same row as masking first. The $-\infty$ version is simply that, done in one step. (In code, $-\infty$ is usually a very large negative number.)`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "Rows add to one, columns do not",
      md: String.raw`The softmax runs along each row, so every **row** adds to 1. A column is something else: how much attention every later position pays to one given position. An early word that many later words read can have a column sum far above 1, and a word nobody reads can have one near 0.`,
    },
    { kind: "h", id: "one-pass-many-predictions", text: "One pass, many predictions" },
    {
      kind: "p",
      md: String.raw`With the mask, a single forward pass over a sentence of $T$ tokens gives $T$ separate next-token predictions, each made honestly from the part of the text before it. Without the mask you would have to run the model $T$ times on shorter and shorter prefixes to get the same set. The matrix is where that pays off: of its $T^2$ cells only $T(T+1)/2$ are used, so for 8 tokens it is 36 cells of 64. The other $T(T-1)/2 = 28$ are the triangle that stays empty.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "Try a ledger sentence",
      md: String.raw`Switch the figure to a ledger sentence and look through the heads, in both layers. After the semicolon the model has to name items it has already seen, and the answer can be found only further back in that sentence. Look for a head whose rows from the second list reach back to the first list. The next lesson ranks all eight heads by how much each one does this.`,
    },
  ],
  takeaways: [
    "Row $i$ of the attention matrix holds the weights position $i$ puts on the positions it may read, and every row adds to 1.",
    "The mask sends future scores to $-\\infty$ ahead of the softmax, which removes them from the normalisation entirely.",
    "Zeroing the weights after the softmax leaves rows adding to less than 1, and the shortfall depends on the future scores.",
    "With the mask, one pass over $T$ tokens yields $T$ honest next-token predictions. Of the $T^2$ cells, $T(T+1)/2$ are used.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "A student implements the mask by taking the softmax over the whole row and then setting the future weights to zero. What is wrong with that?",
      options: [
        {
          md: "The row then adds to less than 1, and by an amount that depends on the future scores",
          correct: true,
          why: "The weights were normalised with the future included, so what remains is a partial sum. How far it falls short is a function of the hidden scores, which leaks information about them.",
        },
        {
          md: "Nothing: the two orders always give the same weights",
          why: "They agree only after the row is rescaled to add to 1 again. Left as it is, the zero-after version has the wrong size and a leak.",
        },
        {
          md: "The future positions still receive some weight",
          why: "They do not: they were set to zero. The trouble is with the weights that remain.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "Under the causal mask, what does the first row of the attention matrix, the row of position 1, look like?",
      options: [
        {
          md: "A single weight of 1 on position 1 itself, and zeros elsewhere",
          correct: true,
          why: "Position 1 may read only itself. A softmax over one score is always 1, whatever the score was.",
        },
        {
          md: "Equal weights over every position of the sentence",
          why: "That would mean reading the future, which the mask forbids.",
        },
        {
          md: "All zeros, since there is nothing before position 1 to read",
          why: "A position can always read itself, and a row of weights must add to 1. The lone allowed entry takes all of it.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`A training sequence has 12 tokens. How many cells of its $12 \times 12$ attention matrix does the causal mask hide?`,
      answer: { type: "number", value: 66, tol: 0, abs: 0.001, unit: "cells" },
      hint: String.raw`The hidden cells are those strictly above the diagonal: $0 + 1 + 2 + \dots + 11$.`,
      solution: String.raw`$12 \cdot 11 / 2 = 66$ cells hidden, which leaves $144 - 66 = 78 = 12 \cdot 13 / 2$ cells in use.`,
    },
    {
      id: "e2",
      prompt: String.raw`Position 3 of a four-token sentence has the scaled scores $(0, 2, 4, 6)$ against positions 1 to 4. Apply the mask first and then the softmax: how much weight does position 3 give itself? Give it to three decimal places.`,
      answer: { type: "number", value: 0.86681, tol: 0.01 },
      hint: String.raw`Position 4 is hidden, so only the scores 0, 2 and 4 remain: $e^{4} / (e^{0} + e^{2} + e^{4})$.`,
      solution: String.raw`$e^0 = 1$, $e^2 = 7.389$ and $e^4 = 54.598$ add to 62.987, so the weight is $54.598 / 62.987 \approx 0.867$. The other two weights are about 0.016 and 0.117, and the row adds to 1.`,
    },
    {
      id: "e3",
      prompt: String.raw`With the same scores $(0, 2, 4, 6)$ the softmax is wrongly taken over all four positions first, and the weight on position 4 is then set to zero. What do the remaining three weights add to? Give it to three decimal places.`,
      answer: { type: "number", value: 0.13505, tol: 0.01 },
      hint: String.raw`Add $e^0$, $e^2$, $e^4$ and divide by the sum of all four exponentials, including $e^6$.`,
      solution: String.raw`$62.987 / (62.987 + 403.43) \approx 0.135$. The future score of 6 swallowed 86.5% of the weight before it was thrown away, so the remaining row is tiny, and its size is a signal about the hidden position.`,
    },
  ],
  readings: [
    {
      title: "Attention is all you need",
      authors: "Vaswani, Shazeer, Parmar, Uszkoreit, Jones, Gomez, Kaiser, Polosukhin",
      year: 2017,
      url: "https://arxiv.org/abs/1706.03762",
      why: "Introduces masked self-attention in the decoder, with future positions set to $-\\infty$ before the softmax.",
    },
    {
      title: "Improving language understanding by generative pre-training",
      authors: "Radford, Narasimhan, Salimans, Sutskever",
      year: 2018,
      url: "https://cdn.openai.com/research-covers/language-unsupervised/language_understanding_paper.pdf",
      why: "A decoder-only, causally masked transformer trained to predict the next token, the shape of the model in this course.",
    },
    {
      title: "A mathematical framework for transformer circuits",
      authors: "Elhage et al.",
      year: 2021,
      url: "https://transformer-circuits.pub/2021/framework/index.html",
      why: "Reads an attention pattern as a table of who reads whom, and follows the information through such tables layer by layer.",
    },
  ],
  source: { smileyId: "c3", files: ["tutorlessons2.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
