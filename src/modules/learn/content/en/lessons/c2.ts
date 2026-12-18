import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c2; files: tutorlessons2.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) each position's vector is multiplied by three different matrices giving three vectors with three jobs: the query (what this
 *     position looks for), the key (what it offers to anyone looking) and the value (what is handed over when picked); keeping
 *     "what I advertise" apart from "what I hand over" is the trick
 *  2) figure c2-qkv: live numbers from the trained micro model: query dotted with each key, divided by sqrt(head width), softmax,
 *     weighted values
 *  3) heading, why divide by sqrt(d): a dot product of two vectors with d independent components grows like sqrt(d); undivided,
 *     scores grow with width, the softmax saturates, one position takes nearly all the weight and the gradient through the softmax
 *     nearly vanishes; dividing keeps scores at a usable scale whatever the width
 *  4) aside: the figures from here on run our own small model: whole words, 44-word vocabulary
 * exercises (meta): scaled score of q and k at width 4 = 2; softmax weight of the first of three scores; weighted blend of values;
 * standard deviation of an unscaled dot product at width 128 = 11.3 (ours: different vectors, a two-key softmax with sigmoid
 * weights, and width 64)
 * check (meta): is the score i gives j the same as j gives i? (ours: why keys and values are separate, why the scale matters, and
 * the asymmetry of scores)
 * Smiley product references are dropped; the worked numbers, the filing-room picture and the wording are our own.
 */
const lesson: Lesson = {
  id: "c2",
  track: "c",
  title: "Queries, keys and values",
  blurb: "How each position becomes a question, a label and a payload, and the single dot product that links them. Our small trained transformer supplies the numbers in the figures.",
  keywords: ["query", "key", "value", "scaled dot product", "softmax", "attention", "projection"],
  terms: ["query", "key", "value"],
  prereq: ["c1"],
  goals: [
    "Work out by hand the scaled score between one query and one key.",
    "Convert a row of scores into weights that add to 1, and use them to blend value vectors.",
    "Explain why scores are divided by $\\sqrt{d}$, and how large an unscaled score gets.",
    "Explain why keys and values come from separate matrices.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Think of a filing room. A person walks in with a **question** on a sticky note. Every folder has a **label** on its tab and **contents** inside. The person compares the note with each label, decides how well each one matches, and then reads from the folders in proportion to those matches. What is on the label need not be what is in the folder, and that separation is what this lesson is about.`,
    },
    {
      kind: "p",
      md: String.raw`In attention, each position's vector $x$ goes through three different learned matrices and comes out as three different vectors:

- the [[query|query]] $q = W_Q x$, the question this position asks;
- the [[key|key]] $k = W_K x$, the label it shows to anyone who is asking;
- the [[value|value]] $v = W_V x$, the content it gives away when it is chosen.

Position $i$ compares its query with the key of each position it may read, turns the comparisons into weights, and blends the values:

$$s_{ij} = \frac{q_i \cdot k_j}{\sqrt{d}}, \qquad a_{ij} = \frac{e^{s_{ij}}}{\sum_{m} e^{s_{im}}}, \qquad o_i = \sum_j a_{ij}\, v_j .$$

Here $d$ is the width of the query and key vectors, and the sum over $m$ runs over the same positions as the blend. The dot product is large when the two vectors point the same way, so a key that matches the query gets a big score and, after the softmax, a big share of the weight.`,
    },
    { kind: "h", id: "one-query-by-hand", text: "One query, by hand" },
    {
      kind: "p",
      md: String.raw`Take a head of width $d = 4$ with the query $q = (1, 2, 0, 1)$ looking at three positions, with keys $k_1 = (1, 0, 1, 1)$, $k_2 = (0, 1, 1, 0)$, $k_3 = (2, 1, 0, 2)$ and values $v_1 = (1, 0)$, $v_2 = (0, 1)$, $v_3 = (3, 1)$.

The dot products are $q \cdot k_1 = 1 + 0 + 0 + 1 = 2$, then $q \cdot k_2 = 0 + 2 + 0 + 0 = 2$, then $q \cdot k_3 = 2 + 2 + 0 + 2 = 6$. Dividing by $\sqrt{4} = 2$ gives the scores $(1, 1, 3)$. The softmax gives $e^1 = 2.718$, $e^1 = 2.718$, $e^3 = 20.09$, which add to 25.52, so the weights are $(0.107, 0.107, 0.787)$. They add to 1. The output is

$$o = 0.107\,(1,0) + 0.107\,(0,1) + 0.787\,(3,1) \approx (2.47,\; 0.89),$$

dominated by the third position, which both matched the query and had the biggest values to give. Two keys that score alike get alike weights, and a gap of two points in the score (3 against 1) already means a weight about seven times larger.`,
    },
    { kind: "figure", id: "c2-qkv" },
    {
      kind: "p",
      md: String.raw`The figure runs the real thing on the small transformer trained for this course. Pick a sentence, a layer and a head, then choose the query word. You get its query dotted with the key of every word it may read, divided by $\sqrt{8}$ (this model's head width is 8), the softmax bars, and the blended values. The bars always add to 1.00. Try a plain sentence and a ledger sentence, and compare how pointed the bars are in different heads.`,
    },
    { kind: "h", id: "why-divide-by-the-square-root", text: "Why divide by the square root of d" },
    {
      kind: "p",
      md: String.raw`Suppose the components of $q$ and $k$ are independent, each with mean 0 and variance 1. Then $q \cdot k$ is a sum of $d$ products, each with variance 1, so the sum has variance $d$ and spread $\sqrt{d}$. At width 8 a typical raw score is about 2.8 away from zero, at width 128 about 11.3. The wider the head, the larger the scores.

Large scores are a problem. After the exponential, a gap of ten points means a weight about 22,000 times larger, so the softmax becomes nearly one-hot and one position takes essentially all the weight. Worse, the slope of the softmax with respect to a score is $a(1-a)$, which is close to zero when a weight is close to 0 or 1. The gradient through attention dies and the head stops learning. Dividing by $\sqrt{d}$ brings the typical score back to about 1, whatever the width.`,
    },
    { kind: "h", id: "address-and-cargo", text: "Address and cargo" },
    {
      kind: "p",
      md: String.raw`Why do keys and values come from different matrices? Because *being easy to find* and *being useful once found* are different things. A position can advertise itself as "the word right after a name" through its key, while the value it hands over carries something else entirely, such as which object came next. If one vector served as both, the thing a position hands over would be forced to equal how it is searched for.

The same split makes scores **asymmetric**. The score position $i$ gives position $j$ is $q_i \cdot k_j$, while the score $j$ gives $i$ is $q_j \cdot k_i$. These involve different pairs of vectors, so one position can look hard at another that pays it no attention in return.`,
    },
    {
      kind: "callout",
      tone: "aside",
      title: "About the model in the figures",
      md: String.raw`Most figures from here on run a small decoder-only transformer built the way larger ones are: RMSNorm, rotary position embedding, a gated MLP and a tied output matrix. It has 22,048 parameters, 2 layers and 4 heads of width 8, and it uses **whole words** from a vocabulary of 44 instead of word pieces. Real models never do that, but here every label in every figure is a word you can read. A word outside the 44 is refused by the figure with a message.`,
    },
  ],
  takeaways: [
    "Query: what a position looks for. Key: what it advertises. Value: what it hands over if picked. All three are linear maps of the same vector.",
    "The weights come from a softmax over the scores $q \\cdot k / \\sqrt{d}$, and the output adds up the values in those proportions.",
    "Were the $\\sqrt{d}$ left out, scores would grow with the width, the softmax would saturate and its gradient would nearly vanish.",
    "Keys and values are separate so that how a position is found can differ from what it passes on, and the score from $i$ to $j$ need not equal the score from $j$ to $i$.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "A head could have used a single matrix to make both keys and values. What does using two buy?",
      options: [
        {
          md: "Being found and being used can rest on different information",
          correct: true,
          why: "The key serves only for matching and the value only for passing on. A position can match a search because of one feature and contribute something else once chosen, which is what lets a head find one word and move another.",
        },
        {
          md: "It saves computation, since each separate projection can be smaller",
          why: "The opposite. Two projections of the same size cost twice as much as one, and nothing is saved by splitting the roles.",
        },
        {
          md: "The keys need a different width from the values in every head",
          why: "In standard attention keys and values have the same width. The split is about role and not about shape.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "A head's width grows from 16 to 64, and the scores are not rescaled. Roughly how does the typical size of a raw score change, given query and key components of equal spread?",
      options: [
        {
          md: "It doubles, because its spread is $\\sqrt{d}$",
          correct: true,
          why: "The spread of a dot product of $d$ independent terms is $\\sqrt{d}$, and $\\sqrt{64} / \\sqrt{16} = 8/4 = 2$. That growth is what the division by $\\sqrt{d}$ cancels.",
        },
        {
          md: "It quadruples, in line with the width",
          why: "The width quadruples, and so does the variance of the score, but the typical size is the square root of the variance, so it only doubles.",
        },
        {
          md: "It stays the same, because the softmax rescales the scores",
          why: "The softmax turns scores into weights and does not shrink them first. Large raw scores give a softmax that is nearly one-hot.",
        },
      ],
    },
    {
      id: "q3",
      prompt: "Suppose positions 2 and 5 may read each other, as in a setting with no mask. Position 5 gives position 2 a high score. What does that say about the score position 2 gives position 5?",
      options: [
        {
          md: "Nothing: the two scores come from different pairs of vectors, $q_5 \\cdot k_2$ and $q_2 \\cdot k_5$",
          correct: true,
          why: "Queries and keys come from different matrices, so asking and being found are different acts. One position can look hard at another that has no interest in it.",
        },
        {
          md: "It is the same, since a dot product does not depend on the order of its two vectors",
          why: "The dot product of two given vectors is symmetric, yet these are two separate products with different partners, so nothing forces them to be equal.",
        },
        {
          md: "It must be equally high, since attention works the same way in both directions",
          why: "Nothing makes the two scores match. Each has its own query and its own key, so a position can be sought by one that it does not seek in return.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`A head of width 4 has the query $q = (3, -1, 2, 0)$ and the key $k = (1, 2, -1, 4)$. What is the scaled score $q \cdot k / \sqrt{4}$?`,
      answer: { type: "number", value: -0.5, tol: 0, abs: 0.001 },
      hint: String.raw`Do the dot product first, then divide by $\sqrt{4} = 2$.`,
      solution: String.raw`$3 \cdot 1 + (-1) \cdot 2 + 2 \cdot (-1) + 0 \cdot 4 = 3 - 2 - 2 + 0 = -1$, and $-1 / 2 = -0.5$. A negative score means the key points somewhat against the query.`,
    },
    {
      id: "e2",
      prompt: String.raw`A query's scaled scores against two keys are $(1, 3)$, and the two values are $v_1 = (8, 2)$ and $v_2 = (4, 6)$. Compute the first number of the blended output vector, to three decimal places.`,
      answer: { type: "number", value: 4.47681, tol: 0.01 },
      hint: String.raw`The weights are $e^1/(e^1 + e^3)$ and $e^3/(e^1 + e^3)$. Then blend the first components, 8 and 4.`,
      solution: String.raw`The weights are $1/(1 + e^{2}) \approx 0.1192$ and $e^{2}/(1 + e^{2}) \approx 0.8808$. The first component is $0.1192 \cdot 8 + 0.8808 \cdot 4 \approx 4.477$. The output sits close to $v_2$, since its score was higher by 2.`,
    },
    {
      id: "e3",
      prompt: String.raw`Every number in a query and in a key is drawn independently with mean 0 and variance 1. For vectors of length 64, how large is the standard deviation of the raw dot product $q \cdot k$, before any scaling?`,
      answer: { type: "number", value: 8, tol: 0, abs: 0.001 },
      hint: String.raw`A sum of 64 independent terms, each of variance 1, has variance 64.`,
      solution: String.raw`The variance is 64, so the standard deviation is $\sqrt{64} = 8$. Dividing by $\sqrt{64} = 8$ brings the scores back to a spread of about 1.`,
    },
  ],
  readings: [
    {
      title: "Attention is all you need",
      authors: "Vaswani, Shazeer, Parmar, Uszkoreit, Jones, Gomez, Kaiser, Polosukhin",
      year: 2017,
      url: "https://arxiv.org/abs/1706.03762",
      why: "Scaled dot-product attention and the argument for dividing by the square root of the key width, in the original paper.",
    },
    {
      title: "Effective approaches to attention-based neural machine translation",
      authors: "Luong, Pham, Manning",
      year: 2015,
      url: "https://arxiv.org/abs/1508.04025",
      why: "Compares dot-product scoring with the other ways of scoring a match that were in use before it.",
    },
  ],
  source: { smileyId: "c2", files: ["tutorlessons2.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
