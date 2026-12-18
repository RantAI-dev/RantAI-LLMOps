import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c1; files: tutorlessons2.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) track B left a task (probability for the next token) and a representation (one vector per token); what is missing is
 *     vectors that talk to each other: a word late in a sentence can hinge on one early in it
 *  2) figure c1-bottleneck: the running summary against direct links
 *  3) the older answer, a running summary: read in order, update a fixed-size state; important things often do not survive, and
 *     the reading must happen in order, so thousands of cores can still work on only one word at a time
 *  4) heading, the change: attention replaces the summary by direct weighted access; at each position a question of its own and a
 *     blend of what earlier positions hold, weighted by how well each answers; two consequences: distance costs nothing (path
 *     length one) and every position can be computed at once (one matrix product), so training sees a whole sentence in one pass
 *  5) note: the price is work growing with the square of the length (every position against every earlier one), behind the KV
 *     cache, context limits and the cost of long chats
 * exercises (meta): path length 4 to 10 = 6 updates; causal scores for 10 tokens = 55 (ours: 12 updates, 136 scores, a ratio of 3.88)
 * check (meta): generating is still serial although training is parallel (ours: the same point, with a different scenario)
 * Smiley product references are dropped; the worked numbers, the examples and the wording are our own.
 */
const lesson: Lesson = {
  id: "c1",
  track: "c",
  title: "Why attention",
  blurb: "The problem attention solves: how can a word near the end of a text reach a word near its start without every word in between having to carry the message?",
  keywords: ["attention", "recurrent network", "bottleneck", "long range", "parallel", "quadratic cost", "transformer"],
  terms: ["attention"],
  prereq: ["b5"],
  goals: [
    "Say why a running summary of fixed size limits what a recurrent reader can recall, and why it forces one-step-at-a-time work.",
    "Describe attention as each position collecting a mix of earlier positions, favouring those that fit what it wants.",
    "Count the update steps a recurrent net needs to carry a fact across a gap, and the number of position pairs causal attention scores.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Track B left us with a job and a representation. The job is to put a probability on the next token. The representation is one vector per token. What is still missing is any way for those vectors to **talk to each other**. In *"the ruby was kept in a drawer, and hours later dee took the ... out"*, the last word hinges on a word near the start, while everything between them is beside the point. A model that cannot connect the two positions cannot make that guess.`,
    },
    { kind: "figure", id: "c1-bottleneck" },
    { kind: "h", id: "the-running-summary", text: "The running summary" },
    {
      kind: "p",
      md: String.raw`The older answer was a [[rnn|recurrent network]]. It reads the words in order and keeps one **state**, a vector of fixed length, say 512 numbers. After each word it rewrites the state from the old state and the new word. The state is the network's whole memory, and that causes two separate troubles.`,
    },
    {
      kind: "p",
      md: String.raw`**The memory has a fixed size.** The same 512 numbers must hold a five-word prefix and a five-hundred-word one. Each new word is folded in by overwriting part of what was there, so a fact from far back has to survive every rewrite in between. If the ruby was mentioned at position 5 and the question comes at position 17, the fact has been through $17 - 5 = 12$ rewrites. Gates, as in the [[lstm|LSTM]], make survival likelier, and the [[vanishing-gradient|vanishing gradient]] of track B explains why learning to keep a fact that long is hard in the first place. Even so, everything still has to fit through a single narrow channel.`,
    },
    {
      kind: "p",
      md: String.raw`**The reading is sequential.** The state after word 17 needs the state after word 16, so a text of 2,048 words is a chain of 2,048 dependent steps, even in training, and even on hardware that could run thousands of operations side by side. Most of that hardware sits idle while the chain is walked one link at a time.`,
    },
    { kind: "h", id: "direct-weighted-access", text: "Direct, weighted access" },
    {
      kind: "p",
      md: String.raw`[[attention|Attention]] drops the summary. Every position keeps its own vector, and each position gets to **look back** at all of them. A position puts a question of its own to the earlier positions, scores how well each one answers it, and receives a blend of what they hold, with the best answers counting most. Written for position $i$:

$$\text{result}_i = \sum_{j \le i} a_{ij}\, v_j, \qquad a_{ij} \ge 0, \quad \sum_{j \le i} a_{ij} = 1 .$$

Here $v_j$ is what position $j$ has to give and $a_{ij}$ is the weight position $i$ puts on it. The next two lessons fill in where those weights and values come from. Two consequences are already visible:`,
    },
    {
      kind: "p",
      md: String.raw`- **Distance costs nothing.** Position 17 reads position 5 in one step, as easily as it reads position 16. The path from fact to question has length 1, not 12.
- **All positions can be handled together.** The question of who reads whom is a single matrix product, so training handles a whole sentence in one pass and keeps the hardware busy.`,
    },
    { kind: "h", id: "what-it-costs", text: "What it costs" },
    {
      kind: "p",
      md: String.raw`Nothing is free, and the trade is easy to state. A recurrent net keeps a **small, fixed** memory and pays with a long chain of steps. Attention keeps **one vector for every position it has read**, so its memory grows with the text, and it pays with a large number of comparisons: each position is compared with every earlier one. Short direct paths and a growing memory replace a long chain and a fixed one. For the texts language models are trained on, that has turned out to be the better bargain, mostly because the comparisons can all run side by side.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "The price is the square of the length",
      md: String.raw`Position $i$ scores itself and every earlier position, so it computes $i$ scores. Over a text of $T$ tokens that adds up to $T(T+1)/2$ scores. Doubling the text roughly quadruples the work: $32 \cdot 33 / 2 = 528$ is close to four times $16 \cdot 17 / 2 = 136$ (3.88 times). Much of what makes long texts expensive later in this track, from how memory is spent to why a long chat costs more per word than a short one, traces back to this one fact.`,
    },
    {
      kind: "callout",
      tone: "aside",
      title: "Parallel to read, serial to write",
      md: String.raw`Seeing every position at once is a property of **training and reading**, where the whole text is already known. When a model is *writing*, word 51 does not exist until word 50 has been chosen, so generation still proceeds one token after another. Attention removed the chain from reading, and left the chain in writing.`,
    },
  ],
  takeaways: [
    "A recurrent reader squeezes the past into one fixed-size state, so a distant fact must survive every update on the way, and the steps cannot run side by side.",
    "With attention, each position collects a mix of what earlier positions hold, favouring the ones that fit its own need.",
    "Distance costs nothing: a fact is one step away however far back it sits.",
    "Training can compute all positions at once. The price is $T(T+1)/2$ scores for a text of $T$ tokens, about four times as many when the text doubles.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "A recurrent net and an attention layer both have to answer a question whose clue sits 40 words back. What is the main structural difference in how the clue reaches the answer?",
      options: [
        {
          md: "Attention reads the clue's own vector directly, while the recurrent net has it relayed through 40 state updates",
          correct: true,
          why: "That is the whole contrast. Attention's path from clue to answer is one step whatever the gap, while a recurrent net's path grows with the gap, and each hop is a chance for the fact to be overwritten.",
        },
        {
          md: "Attention makes the recurrent state larger, so the clue fits",
          why: "Attention has no running state to enlarge. Each position keeps its vector and later positions read it, so memory grows with the text instead of staying fixed.",
        },
        {
          md: "Attention shortens the text, so there are fewer words between clue and answer",
          why: "The text is untouched. The gap is still 40 words, but the path through the model no longer has to cover it hop by hop.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "Attention lets a model compute all positions of a training sentence at once. Does it let the model produce a 100-word reply in one parallel step?",
      options: [
        {
          md: "No: each reply word depends on the word chosen just before it, so writing remains serial",
          correct: true,
          why: "In training every word is already known, so every position can be handled together. In writing, word 51 cannot be computed until word 50 has been picked.",
        },
        {
          md: "Yes: with all positions in parallel, the whole reply comes out together",
          why: "That works only when the words already exist. A reply is made one word at a time, and each choice feeds into the next.",
        },
        {
          md: "Yes, provided the model is large enough",
          why: "Size has no bearing on it. The dependence of each new word on the previous choice is a feature of generating text, not of hardware limits.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`In a recurrent net, a fact read at word 5 must still be present when word 17 is processed. How many state updates does it pass through on the way? (With attention it is a single step.)`,
      answer: { type: "number", value: 12, tol: 0, abs: 0.001, unit: "updates" },
      hint: String.raw`Count the updates made at words 6, 7, ..., 17.`,
      solution: String.raw`Words 6 to 17 each rewrite the state, so $17 - 5 = 12$ updates, each a chance for the fact to be overwritten. Attention reads word 5 straight from word 17, so the path has length 1 whatever the distance.`,
    },
    {
      id: "e2",
      prompt: String.raw`A causal attention layer runs over a sentence of 16 tokens. Every position scores each earlier position and also itself. How many scores does the layer compute in all?`,
      answer: { type: "number", value: 136, tol: 0, abs: 0.001, unit: "scores" },
      hint: String.raw`Position 1 has 1 score, position 2 has 2, and so on up to position 16: $1 + 2 + \dots + 16$.`,
      solution: String.raw`$16 \cdot 17 / 2 = 136$. Each of the 16 positions contributes as many scores as its own position number.`,
    },
    {
      id: "e3",
      prompt: String.raw`The sentence doubles from 16 tokens to 32. By what factor does the number of causal scores grow? Give it to two decimal places.`,
      answer: { type: "number", value: 3.88235, tol: 0.01 },
      hint: String.raw`Work out $32 \cdot 33 / 2$ and divide by the 136 from the last exercise.`,
      solution: String.raw`$528 / 136 \approx 3.88$. Doubling the length gives close to four times the work, and the factor gets closer to 4 as the text grows, since the count behaves like $T^2/2$.`,
    },
  ],
  readings: [
    {
      title: "Neural machine translation by jointly learning to align and translate",
      authors: "Bahdanau, Cho, Bengio",
      year: 2015,
      url: "https://arxiv.org/abs/1409.0473",
      why: "Attention first appeared here, added to a recurrent translator precisely so the decoder could consult each input position and not just one summary vector.",
    },
    {
      title: "Long short-term memory",
      authors: "Hochreiter, Schmidhuber",
      year: 1997,
      url: "https://doi.org/10.1162/neco.1997.9.8.1735",
      why: "The best running-summary reader of its time, and a clear view of how hard it is to carry information far through a state.",
    },
    {
      title: "Attention is all you need",
      authors: "Vaswani, Shazeer, Parmar, Uszkoreit, Jones, Gomez, Kaiser, Polosukhin",
      year: 2017,
      url: "https://arxiv.org/abs/1706.03762",
      why: "Dropped recurrence altogether, so that every position is computed at once from direct links to the others.",
    },
  ],
  source: { smileyId: "c1", files: ["tutorlessons2.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
