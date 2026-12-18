import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley b2; files: tutorlessons.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) a token id is an arbitrary integer; the first thing a model does is replace it with a row of a big lookup table, the
 *     embedding, a learned vector in which geometry means something
 *  2) figure b2-embed: words start at random points, the only pressure is "words that keep company point alike"; names, verbs and
 *     objects each cluster; no label said what a name is
 *  3) heading, directions not just positions: differences can be added; king - man + woman = queen; the same operation on a corpus
 *     small enough to check
 *  4) figure b2-arith; aside: arithmetic is famous because it sometimes works and demonstrates well; on a small corpus it works for
 *     exactly the relations the corpus contains and gives nonsense for the rest; some relations are consistent directions
 *  5) heading, in a real model: one row per vocabulary entry (151,936 rows of 2,560 numbers in Qwen3-4B = 389 million parameters
 *     before any layer); in many small models the same table read the other way is the output head, "tied"
 *  6) the first vector is the opening entry of the residual stream, which the track on attention returns to
 * exercises (meta): table size 388,956,160; embedding plus untied head 777,912,320; cosine of (1,2,2) and (2,0,1) = 0.596
 * Our own corpus and training, not Smiley's: the figures show vectors from scripts/learn/precompute-embeddings.mts (skip-gram with
 * negative sampling, 16 numbers per word); the lesson quotes only results asserted in src/modules/learn/embeddings.test.ts.
 * Facts (unverified offline): Qwen3-4B has vocabulary 151,936 and width 2,560 and ties its embedding to its output head.
 * Smiley product references (the Structure tab of its file explorer) are dropped.
 */
const lesson: Lesson = {
  id: "b2",
  track: "b",
  title: "Embeddings: a direction with a meaning",
  blurb: "Every token id is replaced by a short list of numbers, and training lays those lists out so that closeness stands for kinship in meaning.",
  keywords: ["embedding", "word2vec", "skip-gram", "cosine similarity", "vector arithmetic", "tied embeddings", "vocabulary"],
  terms: ["embedding"],
  prereq: ["a1", "b1"],
  goals: [
    "Work out the parameter count of an embedding table from the vocabulary size and the width.",
    "Calculate the cosine similarity between two vectors and interpret it as how related they are.",
    "Explain what it means for the output head to be tied, and what that saves.",
    "Say plainly when vector arithmetic such as king minus man plus woman works, and when it does not.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`A token id is only a whole number. Number 4,812 has no more in common with 4,813 than with 50,000. The model therefore begins by exchanging each id for one row of a big lookup table, the [[embedding|embedding]]. That row is a learned vector, and in it *distances and directions carry meaning*.`,
    },
    { kind: "figure", id: "b2-embed" },
    {
      kind: "p",
      md: String.raw`Every row starts as random numbers. Learning then follows a single rule: words that appear in similar company get nudged towards pointing in similar directions. From that alone the names collect in one region, the verbs in another and the objects in a third, although nobody told the process what a name is.`,
    },
    { kind: "h", id: "directions-not-just-positions", text: "Directions, not just positions" },
    {
      kind: "p",
      md: String.raw`When a position means something, the gap between two positions does as well, and gaps can be added to other points. The classic demonstration is *king − man + woman ≈ queen*. The next figure repeats that kind of sum on a corpus small enough to inspect by eye, and also shows pairs where it breaks.`,
    },
    { kind: "figure", id: "b2-arith" },
    {
      kind: "callout",
      tone: "aside",
      title: "Handle this one with care",
      md: String.raw`Vector arithmetic gained its fame because, when it works, it makes a striking show. All three presets in the figure use the same relation, from a country to its capital. *oslo − norway + chile* lands closest to *santiago*, the capital of Chile, but *tokyo − japan + peru* lands on *oslo* instead of *lima*, and the Egypt sum lands on *lima* instead of *cairo*. Each time the result is a capital, so the direction is real, yet in a corpus this small it points at the right kind of word more reliably than at the right word. That mixed result is the fair summary: a relation can form a rough direction that you can add and subtract, and nothing promises how precise it will be, or that other relations form one at all.`,
    },
    { kind: "h", id: "in-a-real-model", text: "In a real model" },
    {
      kind: "p",
      md: String.raw`The table holds one row for every vocabulary entry. A model of the Qwen3-4B kind has 151,936 rows of 2,560 numbers, and that is 389 million parameters spent before any layer computes anything. In many smaller models the same matrix, used in the opposite direction, also scores the next token at the very end. Sharing the weights in this way is called *tying* the head to the embedding, and one matrix then serves both purposes.`,
    },
    {
      kind: "p",
      md: String.raw`This first vector is where the story starts, not where it ends. It becomes the first entry of the residual stream, the running state that later lessons describe and that every layer reads from and writes to.`,
    },
  ],
  takeaways: [
    "An embedding trades an arbitrary integer for a learned vector whose neighbours are related words.",
    "One pressure, similar company gives similar direction, is enough for clusters to form.",
    "A few relations are steady directions that can be added and subtracted, while many are not.",
    "A table of 151,936 × 2,560 numbers comes to 389 million parameters, and a tied head reuses that same table for the output.",
    "The embedding only starts the residual stream, and later layers make each vector depend on context.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "A token always starts with the same embedding. How can the model still tell a river “bank” from a “bank” that holds money?",
      options: [
        {
          md: "Later layers blend the neighbouring words into the vector at that position",
          correct: true,
          why: "As a vector the embedding is only a starting point. Partway through the layers the vector at each position already reflects its surroundings, and attention is what does that.",
        },
        {
          md: "The tokenizer assigns the two meanings separate ids",
          why: "It cannot: one string always maps to one id, so any distinction has to be made inside the model.",
        },
        {
          md: "The table keeps one vector for each sense of a word",
          why: "The table has exactly one row per vocabulary entry, which keeps its size predictable.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "Suppose tokens 4,812 and 4,813 are adjacent entries of the vocabulary. What can you conclude about their embeddings?",
      options: [
        {
          md: "Nothing: an id is arbitrary, and only training decides where each row finishes",
          correct: true,
          why: "An id is merely a row number. Adjacent rows begin random and end wherever training pushes them.",
        },
        {
          md: "They are close, since the table is built and stored in sequence",
          why: "Order in memory is not geometry. A vector's direction is learned, not inherited from its place in the table.",
        },
        {
          md: "They are close, because byte-pair encoding adds related tokens in succession",
          why: "Back-to-back merges can be entirely unrelated strings, and the embedding never treats the id as a quantity anyway.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`An embedding table stores 2,560 numbers per entry for a vocabulary of 151,936 entries. What is its parameter count?`,
      answer: { type: "number", value: 388956160, tol: 0, abs: 0.5, unit: "parameters" },
      hint: "Rows times columns.",
      solution: String.raw`$151{,}936 \times 2{,}560 = 388{,}956{,}160$, the 389 million of the text, spent before a single layer has done any work.`,
    },
    {
      id: "e2",
      prompt: String.raw`Imagine the same model with its own untied output head, a $2{,}560 \times 151{,}936$ matrix. Together, how many parameters would the embedding table and that head contain?`,
      answer: { type: "number", value: 777912320, tol: 0, abs: 0.5, unit: "parameters" },
      hint: "The head has the table's shape, turned on its side.",
      solution: String.raw`$2 \times 388{,}956{,}160 = 777{,}912{,}320$. Tying them saves 389 million parameters, around a tenth of a 4-billion model and a far bigger share of a small one.`,
    },
    {
      id: "e3",
      prompt: String.raw`Take the embeddings $u = (1, 2, 2)$ and $v = (2, 0, 1)$. What is their cosine similarity, $u \cdot v / (\lVert u \rVert \lVert v \rVert)$, to 3 decimal places?`,
      answer: { type: "number", value: 0.59628, tol: 0, abs: 0.0006 },
      hint: String.raw`$\lVert u \rVert = 3$ and $\lVert v \rVert = \sqrt 5$.`,
      solution: String.raw`$u \cdot v = 2 + 0 + 2 = 4$, $\lVert u \rVert = \sqrt 9 = 3$ and $\lVert v \rVert = \sqrt 5 \approx 2.236$, so the cosine is $4 / 6.708 \approx 0.596$: fairly related. Cosine ignores how long the vectors are, which is why it is the usual measure of similarity for embeddings.`,
    },
  ],
  readings: [
    {
      title: "Efficient estimation of word representations in vector space",
      authors: "Mikolov, Chen, Corrado, Dean",
      year: 2013,
      url: "https://arxiv.org/abs/1301.3781",
      why: "word2vec, with the skip-gram and CBOW ways of learning vectors and the analogy test that made vector offsets famous.",
    },
    {
      title: "GloVe: global vectors for word representation",
      authors: "Pennington, Socher, Manning",
      year: 2014,
      url: "https://aclanthology.org/D14-1162/",
      why: "The same geometry obtained from co-occurrence counts, and an argument for why some relations come out as directions.",
    },
    {
      title: "Using the output embedding to improve language models",
      authors: "Press, Wolf",
      year: 2017,
      url: "https://arxiv.org/abs/1608.05859",
      why: "The tied head: reading the embedding table backwards to serve as the output layer.",
    },
  ],
  source: { smileyId: "b2", files: ["tutorlessons.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
