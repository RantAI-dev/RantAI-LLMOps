import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c4; files: tutorlessons2.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) attention is run several times per block with different matrices on different slices of the vector, and the results are
 *     joined; each run is a head, and heads specialise
 *  2) figure c4-heads: the eight heads of our trained model with their measured scores, ablation numbers and attention patterns
 *  3) heading, the copy head: one cell far brighter than the rest; find where this token appeared before and look at what followed
 *     it; the smallest well-understood circuit in language models, usually called an induction head; findable because the ledger
 *     bindings are random per document, so no statistic over the corpus can answer, only a lookup inside the same document
 *  4) aside: the same measure finds such heads in real models, with the usual two-step structure: a previous-token head in an early
 *     layer writes "the token before me was X" into the stream and a later head keys on it
 *  5) heading, why several rather than one wide one: one attention has one query per position and so asks one question; four
 *     heads ask four in parallel at a quarter of the width each, the same total arithmetic
 * exercises (meta): head width = model width / heads; joined width = heads x head width; where an induction head attends in a
 * repeated sequence (ours: a 640-wide layer with 10 heads, the attention matrices of our model, a ledger-style sequence)
 * check (meta): four heads of width 8 against one of width 32 cost about the same (ours: the same fact, plus what a score means)
 * Our own addition: the micro model's head roles are only partly clean, so the lesson states the measured scores and says so.
 * Smiley product references (head_classes, Explore) are dropped; the examples, numbers and wording are our own.
 */
const lesson: Lesson = {
  id: "c4",
  track: "c",
  title: "Many heads, different jobs",
  blurb: "Within one layer, several attentions work in parallel. Training sends them off to different jobs, and in our model a few of them do something specific that we can measure.",
  keywords: ["multi-head attention", "head", "ablation", "induction", "copying", "previous token", "specialisation"],
  terms: ["head"],
  prereq: ["c3"],
  goals: [
    "Derive the width of a single head from the layer width and the number of heads, and see why splitting costs almost nothing.",
    "Predict where a head that copies from earlier text attends in a repeated sequence, and what it then predicts.",
    "Read measured head scores and ablation results without turning them into more of a story than they support.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`One attention gives each position one set of weights, so it can ask only one question. A layer therefore runs several attentions side by side, each with its own matrices, and each such unit is a [[head|head]]. In our model the vectors are 32 wide and there are 4 heads. Head $h$ takes its own 8-wide slice of the queries, keys and values (equivalently, its own $32 \times 8$ projection matrices), does everything from the last two lessons on that slice, and gives an 8-wide result. The four results are laid end to end to make 32 numbers again, and one more matrix $W_O$ mixes them before they go back into the stream:

$$\text{layer output} = W_O \,\big[\, o^{(1)} \,\Vert\, o^{(2)} \,\Vert\, o^{(3)} \,\Vert\, o^{(4)} \,\big]$$

Splitting a layer into heads is nearly free in arithmetic. Counting multiplications, the scores of one head of width 32 take about $32\,T^2$, and four heads of width 8 take $4 \cdot 8 \cdot T^2 = 32\,T^2$ as well. The difference is what you get for it: four separate weightings of the same text, so four different things can be looked at at once.`,
    },
    { kind: "h", id: "heads-are-not-copies", text: "Heads are not copies of each other" },
    {
      kind: "p",
      md: String.raw`The heads begin with different random matrices and are pushed in different directions by training, so they end up doing different jobs. Studies of larger models have found heads that look at the previous word, heads that look at the first word of the text, heads that follow syntax, and heads that copy. To make this concrete, the figure scores each head of our model on three simple things:

- the **previous-token score**: the mean weight the head puts on the word just before the current one;
- the **first-token score**: the mean weight it puts on the first word of the text;
- the **induction score**: the mean weight it puts on the word that followed the latest earlier occurrence of the current word, wherever such an earlier occurrence exists.`,
    },
    { kind: "figure", id: "c4-heads" },
    {
      kind: "p",
      md: String.raw`The figure lists the eight heads, four in each of two layers, each titled by layer and head, such as layer 1, head 1 (L1H1 for short). For each it shows the three scores, a number labelled *Copy without it*, which is the measured copy accuracy with that head removed, and, for a sentence you choose, the head's attention pattern. Ablating a head means setting its output to zero and running the model again, which tells you what the model loses without it.`,
    },
    { kind: "h", id: "the-copy-task", text: "The copy task" },
    {
      kind: "p",
      md: String.raw`Our model reads two kinds of sentence. One is plain, like *ana reads the book .* The other is a **ledger**: a list of items, then the same list again, as in *ledger : iron tin gold ; iron tin gold .* The items in each list are drawn at random, so no statistic over the whole corpus can say what comes after *iron* in a particular ledger. The only way to name the second list is to find the earlier occurrence of the item just read and take the word that followed it there. Trained as described, the model gets all the copied items right, with a copy accuracy of 1.000 on the ledger sentences. Copy accuracy counts the items of the second list after the first one: for each, is the model's likeliest next word the right item? The first item after the semicolon and the final full stop are checked separately, and both also score 1.000.

A head that does this has a simple recipe: *find where the current word occurred earlier, look at the word after it, and pass that word on.* In *ledger : zinc ruby jade ; zinc ruby*, a head sitting on the last *ruby* looks back to the earlier *ruby*, steps one to the right, lands on *jade*, and so predicts *jade*. Such a head is usually called an **induction head**, and lesson c10 looks at one from two sides. It can only be doing a lookup inside this sentence, since nothing else could tell it the answer.`,
    },
    { kind: "h", id: "what-our-model-shows", text: "What our model actually shows" },
    {
      kind: "p",
      md: String.raw`Here are the measured results, and then what they do and do not tell us.

**Induction scores.** Four heads stand out: L1H1 at 0.699, L1H0 at 0.665, L1H3 at 0.487 and L0H2 at 0.221. The other four are below 0.04. So the lookup in layer 1 is shared between two strong heads and a weaker one.

**Ablation.** With nothing removed the copy accuracy is 1.000. Zeroing one head at a time gives: L0H3 0.359, L1H1 0.664, L1H0 0.800, L0H1 0.896, L0H2 0.946, then L0H0 0.996, L1H3 0.998 and L1H2 0.999.`,
    },
    {
      kind: "p",
      md: String.raw`Two things are worth noticing. First, a high score does not mean a head is needed: L1H3 puts about half its weight, on average, on the right word, yet removing it costs next to nothing, so the other heads evidently manage without it. Second, the damage is spread over several heads, and the single most harmful removal is L0H3, a layer-0 head whose own induction score is below 0.04. A head can matter a great deal for a job it does not itself perform, for example by preparing something the later heads read. That fits the usual picture from larger models: an early head writes into the stream information about the neighbouring word, and a later head uses it to find the right place.`,
    },
    {
      kind: "callout",
      tone: "warn",
      title: "Do not over-read a tiny model",
      md: String.raw`In the usual two-step story, one clean previous-token head in an early layer feeds one clean induction head in a later one. Our model does not hand us that. The best previous-token score of any head is 0.319, and no single head cleanly plays that part. A model with 22,048 parameters trained once finds *a* way to copy, not necessarily the tidiest. Use the figure to look at the patterns yourself, change the sentence, and treat the scores as measurements and not as a diagram of how every transformer is wired.`,
    },
  ],
  takeaways: [
    "A layer runs several heads, each on its own slice of the vector, and joins their results. Heads specialise, because training pushes them in different directions.",
    "Splitting a layer into narrow heads costs roughly what one wide head would, yet gives several weightings of the text at once.",
    "A copying head locates the previous appearance of the current word and looks at whatever came right after it. It can only be doing a lookup inside the same text, because the ledger lists are random.",
    "In our model the highest induction scores are L1H1 0.699, L1H0 0.665, L1H3 0.487, and the most damaging removal is L0H3. A high score does not mean a head is needed, and the roles are only partly clean.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "A layer of width 32 is built either with one head of width 32 or with four heads of width 8. How do the two compare in the cost of computing scores?",
      options: [
        {
          md: "About the same, since the total width is just split four ways",
          correct: true,
          why: "One head of width 32 costs $32\\,T^2$ multiplications for its scores, and four heads of width 8 cost $4 \\cdot 8\\,T^2 = 32\\,T^2$. What changes is that four separate weightings are computed.",
        },
        {
          md: "Four times as much, since there are four heads",
          why: "Each head works on a quarter of the width, so its scores cost a quarter as much. With four of them the total comes back to where it began.",
        },
        {
          md: "Only a quarter, because each head is narrower",
          why: "That counts the narrowing and forgets that there are four heads. The two effects cancel.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "In the ledger sentences, the items in each list are picked at random. Why does that matter for finding a copying head?",
      options: [
        {
          md: "No statistic over the training corpus can tell the model the second list, so a head that gets it right must be doing a lookup inside the sentence",
          correct: true,
          why: "If the same word always followed *iron*, the model could simply memorise it. With random lists the answer exists only earlier in this sentence.",
        },
        {
          md: "It makes the sentences longer, so there is more text for the head to search",
          why: "The length does not depend on whether the items are random. Only which items appear changes.",
        },
        {
          md: "It makes the softmax spread its weight more evenly, which is easier to read",
          why: "Random lists say nothing about how pointed the weights are. They control what the measure can show, and not the shape of the weights.",
        },
      ],
    },
    {
      id: "q3",
      prompt: "In our model L1H3 has an induction score of 0.487, and removing it leaves the copy accuracy at 0.998. What is the fairest reading?",
      options: [
        {
          md: "Attending to the right word is not the same as being needed: the other heads do the work without it",
          correct: true,
          why: "The score measures where the head looks, and the ablation measures what the model loses. They can disagree, which is why both are shown.",
        },
        {
          md: "The ablation is faulty, since a head with such a high score must matter",
          why: "Nothing is faulty. Other heads, with induction scores of 0.699 and 0.665, can do the lookup, and the model has no need for a third one.",
        },
        {
          md: "L1H3 is the previous-token head",
          why: "Its previous-token behaviour is not what the induction score measures. No single head in this model is a clean previous-token head.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`A layer has vectors 640 wide and splits them across 10 heads of equal size. What is the width of each head?`,
      answer: { type: "number", value: 64, tol: 0, abs: 0.001, unit: "dimensions" },
      hint: "Share the 640 numbers equally among the heads.",
      solution: String.raw`$640 / 10 = 64$. The ten results, laid end to end, make 640 numbers again, the width of the stream the layer adds back into.`,
    },
    {
      id: "e2",
      prompt: String.raw`In our model, $W_Q$, $W_K$, $W_V$ and $W_O$ are each $32 \times 32$, with no biases. How many parameters do these four matrices hold in one layer?`,
      answer: { type: "number", value: 4096, tol: 0, abs: 0.001, unit: "parameters" },
      hint: String.raw`Each matrix has $32 \cdot 32$ entries, and there are four of them.`,
      solution: String.raw`$4 \cdot 32 \cdot 32 = 4096$ per layer, or 8192 across both layers. The four heads share these matrices by taking slices of them, so splitting into heads adds no parameters.`,
    },
    {
      id: "e3",
      prompt: String.raw`A copying head reads the eight-word sequence *ledger : zinc ruby jade ; zinc ruby*, numbered from 1. Standing on the last word, it attends to the word after the earlier occurrence of the current word. At which position number does it look?`,
      answer: { type: "number", value: 5, tol: 0, abs: 0.001 },
      hint: "Find the earlier *ruby*, then step one position to the right.",
      solution: String.raw`The words are numbered ledger 1, : 2, zinc 3, ruby 4, jade 5, ; 6, zinc 7, ruby 8. The earlier *ruby* is at 4, so the head looks at position 5, which holds *jade*, and predicts *jade* as the next word.`,
    },
  ],
  readings: [
    {
      title: "In-context learning and induction heads",
      authors: "Olsson et al.",
      year: 2022,
      url: "https://arxiv.org/abs/2209.11895",
      why: "Finds copying heads of the kind studied here in models of many sizes, and argues that they underlie learning from the prompt.",
    },
    {
      title: "A mathematical framework for transformer circuits",
      authors: "Elhage et al.",
      year: 2021,
      url: "https://transformer-circuits.pub/2021/framework/index.html",
      why: "Works out, from the weights of small models, how a head in one layer can feed a head in the next.",
    },
    {
      title: "Analyzing multi-head self-attention: specialized heads do the heavy lifting, the rest can be pruned",
      authors: "Voita, Talbot, Moiseev, Sennrich, Titov",
      year: 2019,
      url: "https://arxiv.org/abs/1905.09418",
      why: "In a translation model the heads specialise: a few identifiable ones carry the main load, and the others can be removed.",
    },
  ],
  source: { smileyId: "c4", files: ["tutorlessons2.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
