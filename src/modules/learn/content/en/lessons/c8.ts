import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c8; files: tutorlessons2.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) the whole model in one picture, nothing summarised: tokens, embedding rows, blocks, final scores over the vocabulary
 *  2) figure c8-flow; heading, reading it: tokens become embedding rows; q, k and v for a head; attention square with the
 *     masked triangle; projected and added to the stream; the neurons add their update; the second block does the same;
 *     the last position's state times the embedding table read backwards gives one score per word; softmax
 *  3) note: a large model is the same picture with a few numbers changed (blocks, heads, width, vocabulary)
 *  4) heading, where the time goes: prefill handles all prompt positions at once, one big matrix multiplication per matrix;
 *     decode re-runs the stack for a single position, cannot be batched that way, and is limited by reading the weights from memory
 * exercises (meta): cost of the output head, decode speed ceiling from model size and memory bandwidth, head count of a real
 * model. Ours: the head cost for a made-up vocabulary and width, a ceiling from another size, format and bandwidth, and a count of
 * the matrix multiply-adds per position of the micro model.
 * Facts about our own model are from src/modules/learn/lib/micro.ts (44 words, width 32, 2 blocks, 4 heads, ffn 64, tied head).
 * Smiley product references (Analytics, Chat view, Explore) and the specific Qwen3 numbers are dropped.
 */
const lesson: Lesson = {
  id: "c8",
  track: "c",
  title: "The model, end to end",
  blurb: "Every piece of the track in one forward pass: word ids to embedding rows, two blocks, a final norm, scores over the vocabulary, and probabilities.",
  keywords: ["transformer", "forward pass", "logits", "tied embeddings", "prefill", "decode", "memory bandwidth"],
  terms: [],
  prereq: ["c7"],
  goals: [
    "Trace one forward pass from word ids to next-word probabilities and name every stage.",
    "Say which row of the output the model uses to choose the next word.",
    "Count the matrix multiply-adds per position and the cost of the output matrix.",
    "Explain the difference between prefill and decode, and which one memory bandwidth limits.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`You now have every part. This lesson puts them in one line, from words in to probabilities out, using the micro model so that nothing needs to be left out. The figure steps through all the stages for a sentence of your choice. Step through it from the first stage to the last, and pick another sentence to see the same stages again. Prose counts blocks from 1 and the other figures count layers from 0, so block 1 is layer 0 and block 2 is layer 1.`,
    },
    { kind: "figure", id: "c8-flow" },
    { kind: "h", id: "one-pass-stage-by-stage", text: "One pass, stage by stage" },
    {
      kind: "p",
      md: String.raw`Take the sentence *ana reads the book .* with $T = 5$ [[token|tokens]]. Everything is a table with one row per position.

- **Ids and embeddings.** Each word is looked up in the 44-word [[vocabulary|vocabulary]] and replaced by its 32-number [[embedding|embedding]] row. That gives a $5 \times 32$ table, the stream before any block has touched it.
- **Block 1, attention half.** The stream is normalised, then three matrices make a query, a key and a value per position. The queries and keys are rotated by RoPE. Each of the 4 heads, of width 8, builds its own $5 \times 5$ weight table, with the upper triangle empty because of the [[causal-mask|causal mask]], and averages its values with those weights. The four results are put side by side, multiplied by the output matrix and **added** to the stream.
- **Block 1, MLP half.** The stream is normalised again and each position goes through the gated MLP, with a hidden layer of 64 neurons. The result is added to the stream.
- **Block 2.** The same again, with its own weights, on the stream block 1 left behind.
- **Final norm.** One last RMSNorm.
- **Scores.** The $5 \times 32$ table is multiplied by the embedding table turned on its side ($32 \times 44$), which gives a $5 \times 44$ table of [[logit|logits]]: one score per word, per position. The same table that looked words up on the way in is used again to read them off on the way out, which is why the model is said to have tied embeddings.
- **Probabilities.** A softmax turns each row of 44 scores into 44 probabilities that add to 1.`,
    },
    { kind: "h", id: "which-row-is-used", text: "Which row is used" },
    {
      kind: "p",
      md: String.raw`Notice that all 5 rows are computed, and each row is a prediction of the word that follows its own position. During training that is a bargain, since one pass over a sentence gives a prediction, and a loss, at every position. When the model is generating text only the **last** row matters: it is the prediction for the word nobody has written yet. In the figure's last stages, look at which words get the probability for the next word.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "A big model is the same picture",
      md: String.raw`A model with billions of parameters follows exactly these stages. What differs is a handful of numbers: how many blocks, how many heads, how wide the stream is, how many words are in the vocabulary, and a few design details such as how many keys and values are shared. Lesson c11 puts real shapes side by side.`,
    },
    { kind: "h", id: "where-the-time-goes", text: "Where the time goes" },
    {
      kind: "p",
      md: String.raw`Count the work. Nearly every weight is multiplied into a vector once per position, so one position costs about one multiply-add per weight, plus the attention scores, whose number grows with the length of the text. The exceptions are the embedding rows, which are looked up on the way in and cost nothing to fetch, though the same table is used as a real matrix at the output.`,
    },
    {
      kind: "p",
      md: String.raw`Generation has two phases that feel very different. When you give the model a prompt, it processes all the prompt positions at once. That phase is called **prefill**: each weight matrix is read once and applied to every position together, a large, efficient matrix multiplication. After that the model produces one word at a time. Each new word needs the stack run for a *single* new position, and that cannot be batched with the later words of the same text, so for each new word the processor has to read all the weights from memory to do a modest amount of arithmetic on them. This phase is **decode**, and on typical hardware it is limited by how fast memory can deliver the weights, not by arithmetic. If the weights occupy $B$ bytes and the memory delivers $W$ bytes per second, no more than $W / B$ words per second can be produced.`,
    },
    {
      kind: "p",
      md: String.raw`There is also a saving to be had. The mask means position 5 never looks at position 6, so the keys and values of earlier positions do not change when a new word is appended, and they can be kept and reused instead of recomputed. That store is called the key-value cache, and lesson c11 comes back to its size. The next lesson takes the last step: how the probabilities for the final row are turned into a chosen word.`,
    },
  ],
  takeaways: [
    "One pass: ids, embedding rows, blocks of attention and MLP that add to the stream, a final norm, scores over the vocabulary, softmax.",
    "The output matrix is the embedding table used backwards, so the model has one table for reading words in and for scoring them out.",
    "Every position gets a prediction, but when generating only the last row is used.",
    "Nearly every weight is used once per position, so cost per position is about one multiply-add per weight.",
    "Prefill handles all prompt positions together; decode handles one at a time and is limited by memory bandwidth, at most $W/B$ words per second.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "The model has just processed the five words *ana reads the book .* and has to choose the next word. Which output does it use?",
      options: [
        {
          md: "The row of probabilities at the last position",
          correct: true,
          why: "Each row predicts the word after its own position. The last one is the only prediction about a word that has not been written yet. The earlier rows predict words that are already in the text.",
        },
        {
          md: "The average of all five rows",
          why: "The earlier rows answer other questions, such as what follows *ana*, so averaging them would mix unrelated predictions.",
        },
        {
          md: "The first row, since it saw the start of the sentence",
          why: "The first row only knows about the first word, so it is the least informed prediction.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "Which phase of generation is mostly limited by how fast the weights can be read from memory?",
      options: [
        {
          md: "Decode, because each new word needs all the weights for one position",
          correct: true,
          why: "The time goes on fetching the weights, and the arithmetic done with them is small by comparison. That is why the ceiling is bandwidth divided by the size of the weights.",
        },
        {
          md: "Prefill, because the prompt is long",
          why: "Prefill reuses each weight it reads across every prompt position at once, so it spends its time on arithmetic.",
        },
        {
          md: "Neither, because both read the same weights",
          why: "They read the same weights but do very different amounts of work with each one read, so they sit in different regimes.",
        },
      ],
    },
    {
      id: "q3",
      prompt: "A sixth word is appended to a five-word text. Why are the keys and values of the first five positions still valid?",
      options: [
        {
          md: "The causal mask means earlier positions never look at later ones, so their states do not change",
          correct: true,
          why: "Each earlier position was computed from itself and what came before it. Adding a word at the end changes none of that, and RoPE rotates each key by its own position, which has not moved.",
        },
        {
          md: "The weights are updated after each word to keep them in step",
          why: "Weights are fixed while generating. Nothing is learned in this phase.",
        },
        {
          md: "Attention ignores older positions after a few words",
          why: "Attention can reach every earlier position. The reuse works because their states are unchanged, not because they are skipped.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`A model has a stream of width 4,096 and a vocabulary of 32,000 words. The output matrix scores every word at the last position. How many multiply-adds does that take?`,
      answer: { type: "number", value: 131072000, tol: 0.001, unit: "multiply-adds" },
      hint: "One multiply-add for each entry of the output matrix.",
      solution: String.raw`The output matrix has $32{,}000 \times 4{,}096 = 131{,}072{,}000$ entries and the stream is multiplied by all of them, so about 131 million multiply-adds for a single position's scores.`,
    },
    {
      id: "e2",
      prompt: String.raw`A model of 7 billion weights is stored at 1 byte per weight, and the memory can deliver 100 GB per second. Reading every weight once per word, what is the most words per second it can decode? Ignore everything except the weights. Give it to 1 decimal place.`,
      answer: { type: "number", value: 14.2857, tol: 0, abs: 0.06, unit: "words/s" },
      hint: String.raw`Bytes per word is $7 \times 10^9 \times 1$. Divide the bandwidth by that.`,
      solution: String.raw`$7 \times 10^9$ bytes per word, and $100 \times 10^9 / (7 \times 10^9) \approx 14.3$ words per second. Halving the bytes per weight would double the ceiling.`,
    },
    {
      id: "e3",
      prompt: String.raw`Count the multiply-adds that the matrix multiplications of the micro model need for one position: per block four $32 \times 32$ attention matrices (query, key, value, output) and three $32 \times 64$ MLP matrices, two blocks, then the $44 \times 32$ output matrix. Ignore the attention scores, the norms and the embedding lookup.`,
      answer: { type: "number", value: 21888, tol: 0.001, unit: "multiply-adds" },
      hint: "One multiply-add per matrix entry. Do one block, double it, add the output matrix.",
      solution: String.raw`One block: $4 \times 32 \times 32 + 3 \times 32 \times 64 = 4096 + 6144 = 10{,}240$. Two blocks give $20{,}480$, and the output matrix adds $44 \times 32 = 1{,}408$, for $21{,}888$. As a check, the 22,048 parameters minus the embedding table (1,408) and the 160 norm gains leave 20,480 for the two blocks, and the output matrix reuses the embedding table, which adds its 1,408 multiply-adds back.`,
    },
  ],
  readings: [
    {
      title: "Attention Is All You Need",
      authors: "Vaswani, Shazeer, Parmar, Uszkoreit, Jones, Gomez, Kaiser, Polosukhin",
      year: 2017,
      url: "https://arxiv.org/abs/1706.03762",
      why: "The original block diagram, to set beside the pre-norm, RoPE and gated-MLP version built in this track.",
    },
    {
      title: "Using the Output Embedding to Improve Language Models",
      authors: "Press, Wolf",
      year: 2017,
      url: "https://arxiv.org/abs/1608.05859",
      why: "The case for tying the input and output embedding matrices, as our micro model does.",
    },
    {
      title: "Efficiently Scaling Transformer Inference",
      authors: "Pope et al.",
      year: 2022,
      url: "https://arxiv.org/abs/2211.05102",
      why: "Separates the prompt phase from the one-word-at-a-time phase and analyses what limits each.",
    },
  ],
  source: { smileyId: "c8", files: ["tutorlessons2.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
