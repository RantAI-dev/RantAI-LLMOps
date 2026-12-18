import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c5; files: tutorlessons2.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) attention by itself cannot tell word order: shuffle the keys and values and the output is shuffled with them, so position
 *     has to be put in on purpose
 *  2) figure c5-rope; rotary position embedding: take the dimensions of a query or key in pairs and turn each pair by an angle
 *     proportional to the position, at a different rate per pair (fast first, slow last)
 *  3) why only the gap survives: rotating both sides of a dot product by their own angles leaves the difference of the angles
 *  4) why this generalises: the model learns "k tokens back", not "position 512"
 *  5) note: fast pairs give fine local order, slow pairs give rough distance; stretching the slow rates is how a window is extended
 * exercises (meta): rate of a pair from base and head width; angle that reaches the score for two positions; period of a fast and
 * a slow pair. Ours use other numbers and another example: rate of pair 3 at head width 16, period of pair 1, one pair's
 * contribution to a dot product computed by actually rotating two vectors.
 * Facts about our own model are taken from src/modules/learn/lib/micro.ts (split-half pairs, theta 10000, head width 8, context 32).
 * Smiley product references (the metadata tab, rope.freq_base) are dropped.
 */
const lesson: Lesson = {
  id: "c5",
  track: "c",
  title: "Where position comes from",
  blurb: "Attention cannot tell which word came first. Rotary position embedding puts the order back by turning the query and key vectors by an amount that grows with position.",
  keywords: ["positional encoding", "rope", "rotary", "relative position", "rotation", "context window"],
  terms: ["rope"],
  prereq: ["c4"],
  goals: [
    "Explain why attention on its own cannot tell one word order from another.",
    "Work out how fast each pair of a RoPE head turns, given the base and the head width.",
    "Show that the dot product of a rotated query and key depends on the gap between positions only.",
    "Say which pairs carry fine local order, which carry rough distance, and why stretching the slow ones lengthens a window.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Look back over the last four lessons for any mention of word order. There is none. Every score is a dot product of a [[query|query]] with a [[key|key]], and each of those is made from a single token's vector. Take the words before the current one and shuffle them, keys and values together, and the weights get shuffled in the same way and the output comes out exactly as before. So the closing full stop of *ben sells the lamp .* and of *lamp sells the ben .* would get the very same attention output from a lone layer. Order is something the model has to be given.`,
    },
    {
      kind: "p",
      md: String.raw`The original transformer gave it by adding a position vector to each token embedding before the first layer. Most recent models do something different, and our micro model does too: they leave the embedding alone and instead **rotate** the query and key vectors inside every attention layer. That is [[rope|rotary position embedding]], or RoPE.`,
    },
    { kind: "h", id: "turning-pairs-of-numbers", text: "Turning pairs of numbers" },
    {
      kind: "p",
      md: String.raw`A head in the micro model works with 8 numbers per query and per key. RoPE splits them into 4 pairs: dimension 0 with dimension 4, 1 with 5, 2 with 6 and 3 with 7. (Some codebases pair neighbours instead; the idea is the same and only the bookkeeping differs.) Each pair is a point on a plane, and RoPE turns that point about the origin by an angle that is the **position times a rate**:

$$\begin{pmatrix} a' \\ b' \end{pmatrix} = \begin{pmatrix} \cos\phi & -\sin\phi \\ \sin\phi & \cos\phi \end{pmatrix}\begin{pmatrix} a \\ b \end{pmatrix}, \qquad \phi = m\,\omega_p, \qquad \omega_p = \theta^{-2p/d}$$

Here $m$ is the position of the token, $p$ is the pair number, $d$ is the head width and $\theta$ is a constant called the base. Our model has $d = 8$ and $\theta = 10{,}000$, so the four rates are $1$, $0.1$, $0.01$ and $0.001$ radians per token. Drag the position in the figure and watch the pairs turn at their different speeds.`,
    },
    { kind: "figure", id: "c5-rope" },
    {
      kind: "p",
      md: String.raw`Pair 0 takes about $2\pi/1 \approx 6.3$ tokens to go once round. Pair 1 needs about 63, pair 2 about 628 and pair 3 about 6,283. Our context is only 32 tokens long, so in practice pair 0 spins several times, pair 1 turns through about half a circle, and pairs 2 and 3 barely move: at the last position pair 2 has turned $31 \times 0.01 = 0.31$ radians and pair 3 only $0.031$.`,
    },
    { kind: "h", id: "only-the-gap-survives", text: "Only the gap survives" },
    {
      kind: "p",
      md: String.raw`Now the useful part. The query sits at position $m$ and the key at position $n$. The query pair is turned by $m\omega$ and the key pair by $n\omega$, and then the two are dotted. For a rotation matrix $R(\phi)$, turning one vector by $\alpha$ and the other by $\beta$ gives

$$\big(R(\alpha)\,q\big)\cdot\big(R(\beta)\,k\big) = q \cdot R(\beta - \alpha)\,k$$

because $R(\alpha)^{\top} R(\beta) = R(\beta - \alpha)$. Only the *difference* of the two angles is left, and that is $(n - m)\,\omega$, proportional to how far apart the two tokens are. The absolute positions have cancelled.`,
    },
    {
      kind: "p",
      md: String.raw`A tiny check by hand. Take one pair with rate $0.1$, a query $(1, 0)$ and a key $(1, 0)$ before rotation. Put the query at position 8 and the key at position 3: the angles are $0.8$ and $0.3$, and the dot product is $\cos 0.8 \cos 0.3 + \sin 0.8 \sin 0.3 = \cos 0.5 \approx 0.878$. Move both to positions 108 and 103 and the angles are $10.8$ and $10.3$, but the result is $\cos 0.5$ again. Same gap, same score contribution.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "Queries and keys only",
      md: String.raw`RoPE touches nothing but the two sides of the score. The values are not rotated, because they carry what a token contributes and not where it sits, and no position vector is added to the stream. In our model the embedding of *ana* is the same vector at position 0 and at position 20. The head learns to ask "what is one word back?" or "what is five words back?", and the rotation lets the dot product answer.`,
    },
    { kind: "h", id: "fast-pairs-and-slow-pairs", text: "Fast pairs and slow pairs" },
    {
      kind: "p",
      md: String.raw`Because the model only ever sees gaps, it does not have to learn anything specific to position 512. A gap of seven tokens is the same thing at position 20 as at position 5,000, so a rule picked up on short texts keeps working on long ones, at least while the gaps are of a size it has met.`,
    },
    {
      kind: "p",
      md: String.raw`The pairs share out the work. A fast pair completes a circle within a few tokens, so it separates a gap of 1 from a gap of 2 very well but then repeats itself: a gap of 1 and a gap of 7 land at nearly the same angle. A slow pair hardly moves over short gaps, so it is no use for neighbours, but it keeps changing over hundreds or thousands of tokens and so tells a near gap from a far one. A head needs both: sharp local order and a rough sense of distance.`,
    },
    {
      kind: "p",
      md: String.raw`This is also why a trained model's window can be stretched afterwards. If a model is run on texts longer than any it saw in training, the slow pairs reach angles they were never trained on. The research papers listed below rescale the rates, or the positions, so that the angles stay inside the range the model knows, often followed by a little extra training. They differ in how they treat the fast and slow pairs.`,
    },
  ],
  takeaways: [
    "Attention alone cannot see order: shuffle the earlier keys and values and the output is unchanged.",
    "RoPE turns each pair of a query or key by position times a rate, and the rate falls with the pair number as $\\theta^{-2p/d}$.",
    "Both sides of the dot product are rotated, so only the difference of the angles reaches the score: relative position.",
    "Fast pairs give fine local order, slow pairs give rough distance. Within the micro model's 32 positions only pairs 0 and 1 turn noticeably; pairs 2 and 3 barely move.",
    "Stretching the slow rates is one way to make a trained model read longer text.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "One pair holds a query at position 10 and a key at position 4. Both tokens, and all the text between them, are moved 100 places later. What happens to that pair's contribution to the score?",
      options: [
        {
          md: "It stays the same, since the gap is still 6",
          correct: true,
          why: "Query and key are both rotated, so the dot product depends only on the difference of their angles, and that difference is $6\\omega$ before and after the move.",
        },
        {
          md: "It changes, because the angles are now much larger",
          why: "The angles are larger, but the dot product uses their difference and not either one alone. 100 places is added to both positions and cancels.",
        },
        {
          md: "It drops to zero, because the tokens are now far from the start",
          why: "Nothing in the score refers to the start of the text. The pair never learns an absolute position.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "In the micro model's pairs (rates 1, 0.1, 0.01 and 0.001 radians per token), which pair is best at telling a gap of 200 tokens from a gap of 300?",
      options: [
        {
          md: "A middle pair, whose full turn takes a few hundred tokens (rate 0.01)",
          correct: true,
          why: "Its period is about 628 tokens, longer than both gaps, so it has not wrapped around, yet it turns fast enough that 200 and 300 tokens land at clearly different angles (about 2 and 3 radians). Its cosines differ by 0.57, the most of the four pairs.",
        },
        {
          md: "The fastest pair",
          why: "It goes round about every 6 tokens, so after 200 or 300 tokens it has wrapped around dozens of times. The angles alias: whether the two gaps look alike or different is close to chance, not something the pair reports reliably.",
        },
        {
          md: "The slowest pair",
          why: "At 0.001 radians per token it moves only 0.1 radian between a gap of 200 and a gap of 300, and its cosines differ by just 0.025, so it can barely tell them apart. A slow pair is good for very long distances, not for this one.",
        },
        {
          md: "All pairs equally, since they hold the same numbers",
          why: "They hold different numbers, and they differ in rate, which is the whole reason for having several pairs.",
        },
      ],
    },
    {
      id: "q3",
      prompt: "What does RoPE rotate?",
      options: [
        {
          md: "The queries and the keys, in every attention layer",
          correct: true,
          why: "The score is the dot product of a query and a key, so those are the two things that need to carry position. The micro model rotates them right after their projections, in both layers.",
        },
        {
          md: "The token embeddings, once at the input",
          why: "Adding or rotating something at the input is the older style of position information. RoPE leaves the embedding alone and acts again in each layer.",
        },
        {
          md: "The values, so the output knows where each word was",
          why: "Rotating the values would change what is handed over. Position only needs to affect how strongly one token attends to another, which the score decides.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`In a head of width $d = 16$ with base $\theta = 10{,}000$, how fast does pair $p = 3$ turn, in radians per token? Use $\omega_p = \theta^{-2p/d}$.`,
      answer: { type: "number", value: 0.0316228, tol: 0.01, unit: "rad per token" },
      hint: String.raw`The exponent is $-2 \times 3 / 16 = -0.375$.`,
      solution: String.raw`$10{,}000^{-0.375} = 10^{-1.5} \approx 0.0316$ radians per token. Compare pair 0 in any head, which always turns at exactly 1.`,
    },
    {
      id: "e2",
      prompt: String.raw`In the micro model ($d = 8$, $\theta = 10{,}000$), pair 1 turns at $0.1$ radians per token. After how many tokens has it gone once all the way round? Give it to 1 decimal place.`,
      answer: { type: "number", value: 62.8319, tol: 0, abs: 0.06, unit: "tokens" },
      hint: String.raw`A full circle is $2\pi$ radians.`,
      solution: String.raw`$2\pi / 0.1 \approx 62.8$ tokens. The context is only 32 long, so within it this pair never completes a circle: by the last position it has turned about $3.1$ radians.`,
    },
    {
      id: "e3",
      prompt: String.raw`One pair has rate $0.1$ radians per token. Before rotation its query is $(2, 0)$ and its key is $(3, 0)$. The query sits at position 15 and the key at position 7. What does this pair add to the dot product after both are rotated? Give it to 2 decimal places.`,
      answer: { type: "number", value: 4.18024, tol: 0.01 },
      hint: String.raw`Only the gap matters: the angle between them is $(15 - 7) \times 0.1$. For two vectors of lengths 2 and 3 with that angle between them, the dot product is $2 \times 3 \times \cos(\text{angle})$.`,
      solution: String.raw`The gap is 8 tokens, so the angle is $0.8$ radians and the contribution is $6\cos 0.8 \approx 6 \times 0.6967 = 4.18$. Rotating each vector explicitly (to angles $1.5$ and $0.7$) gives the same number, and so would positions 115 and 107.`,
    },
  ],
  readings: [
    {
      title: "RoFormer: Enhanced Transformer with Rotary Position Embedding",
      authors: "Su, Lu, Pan, Murtadha, Wen, Liu",
      year: 2021,
      url: "https://arxiv.org/abs/2104.09864",
      why: "Where RoPE was introduced: the pairwise rotation and the argument that only the offset between two tokens matters.",
    },
    {
      title: "Extending Context Window of Large Language Models via Positional Interpolation",
      authors: "Chen, Wong, Chen, Tian",
      year: 2023,
      url: "https://arxiv.org/abs/2306.15595",
      why: "Squeezing the positions so that a longer text stays inside the angles the model was trained on.",
    },
    {
      title: "YaRN: Efficient Context Window Extension of Large Language Models",
      authors: "Peng, Quesnelle, Fan, Shippole",
      year: 2023,
      url: "https://arxiv.org/abs/2309.00071",
      why: "Treats fast and slow pairs differently when extending a window, keeping local order sharp.",
    },
  ],
  source: { smileyId: "c5", files: ["tutorlessons2.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
