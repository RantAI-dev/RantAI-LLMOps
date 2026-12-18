import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c10; files: tutorlessons4.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) the head's four matrices: queries and keys meet only in the score, so only one product of them matters (QK, "where to look");
 *     values and the output projection meet only in what is written back, so only their product matters (OV, "what to move")
 *  2) figure c10-circuits: the QK attention of the head with the highest induction score, and the effect of switching it off (no OV-push claim)
 *  3) both circuits are low rank (at most the head width), a real constraint that pushes heads to specialise
 *  4) composition: a later head reads a stream that an earlier head has written to, which is how an induction head is built from two layers
 * exercises (meta): bilinear score with a 2x2 matrix; largest rank of the QK product; parameters of the two QK factors
 * Our own examples: a head of width 1 with factors (1,2) and (3,-1); the ratio of full to factored entries for a head of Llama 3 8B;
 * a weighted sum of OV pushes. The micro-model numbers are only those listed in the brief (induction scores, ablation drops).
 * Smiley product references and its figure's token-basis square are dropped; our figure shows the head L1H1 (QK attention and an ablation comparison).
 */
const lesson: Lesson = {
  id: "c10",
  track: "c",
  title: "The two circuits: where to look, what to move",
  blurb: "A head is built from two separate maps that never meet. Keeping them apart is the best way to read what a head does.",
  keywords: ["QK circuit", "OV circuit", "attention head", "induction head", "composition", "rank", "interpretability"],
  terms: ["induction-head"],
  prereq: ["c9", "c4"],
  goals: [
    "Express an attention score as $x_i\\,W_{QK}\\,x_j^\\top$ and evaluate it for small numbers.",
    "Separate a head into where it looks (the QK circuit) and what it moves (the OV circuit).",
    "Bound the rank of both circuits by the head width and say what that limits.",
    "Explain how a head in a later layer can use what an earlier head wrote, and how that builds an induction head.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Lessons [c2](/learn/c2) and [c4](/learn/c4) gave every head four small matrices, $W_Q$, $W_K$, $W_V$ and $W_O$. Follow where each one's output goes and the head turns out to be two independent machines that share nothing except the attention pattern $a_{ij}$.`,
    },
    { kind: "h", id: "two-machines", text: "Two machines that never meet" },
    {
      kind: "p",
      md: String.raw`Write each position as a row vector $x_i$ of width 32. For one head the matrices are slices: $W_Q$ and $W_K$ are $32 \times 8$, and so are $W_V$ and the transpose of $W_O$. A query is $q_i = x_i W_Q$ and a key is $k_j = x_j W_K$, so the score between positions $i$ and $j$ is

$$s_{ij} = \frac{q_i \cdot k_j}{\sqrt{8}} = \frac{x_i \,\big(W_Q W_K^\top\big)\, x_j^\top}{\sqrt{8}}$$

The matrices $W_Q$ and $W_K$ appear only as the product $W_{QK} = W_Q W_K^\top$, a single $32 \times 32$ matrix that turns a pair of positions into a number. This is the **QK circuit**: it decides **where to look**, and it knows nothing about what will be carried back. Try a width-1 example. With $W_Q = (1, 0)^\top$ and $W_K = (1, 1)^\top$ the product is $\begin{pmatrix} 1 & 1 \\ 0 & 0 \end{pmatrix}$. For $x_i = (1, 2)$ and $x_j = (3, 1)$ the score is $x_i W_{QK} x_j^\top = (1, 1)\cdot(3, 1) = 4$, and you get the same $4$ from $q = 1$ and $k = 4$. Notice that the second coordinate of $x_i$ never mattered: this matrix ignores it.

Now the other half. Once the attention weights $a_{ij}$ are fixed, position $i$ receives $\sum_j a_{ij}\, x_j W_V W_O$. The matrices $W_V$ and $W_O$ appear only as $W_{OV} = W_V W_O$, another $32 \times 32$ matrix, the **OV circuit**. It decides **what to move**: what gets written for position $i$ when position $j$ is read, and it knows nothing about why $j$ was chosen. The two circuits meet in one place only, the weights $a_{ij}$ that the QK circuit produces and the OV circuit then uses.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "Two honest caveats",
      md: String.raw`The vectors that reach a head have been through an RMSNorm (lesson [c7](/learn/c7)), which rescales them, and the figure below runs the whole trained model, norms included, so it is an exact replay and not a picture of the matrices alone. Also, with rotary positions (lesson [c5](/learn/c5)) a rotation that depends only on the distance between $i$ and $j$ sits between $W_Q$ and $W_K^\top$, so the QK circuit is really a family of matrices, one for each distance.`,
    },
    { kind: "figure", id: "c10-circuits" },
    { kind: "h", id: "reading-the-figure", text: "Reading the figure" },
    {
      kind: "p",
      md: String.raw`The figure starts on the head with the highest [[induction-head|induction]] score in the trained model, layer 1 head 1 (score 0.699, from lesson [c4](/learn/c4)); the Layer and Head menus let you compare any other. It looks at the chosen head from two sides on a sentence you choose. The first side is the **QK side**: pick a word that is asking, and the figure shows the attention weights that head puts on the earlier words. For an induction head the interesting cases are in the second half of a ledger sentence, where you can check whether the head looks at the word that followed an earlier copy of the asking word.

The second side asks what the head's output is *used for*. It switches that head off and compares the model's probability for the true next word with and without it, along with the model's top guess in each case. This is a measurement of the whole effect of the head, not a view of the OV matrix alone. Do not expect it to show the head writing the copied word in a way you can read off directly: in this model the copying is shared between several heads and the residual stream, so no one head's output, read through the output matrix, spells the answer out.

Two facts keep you honest. First, the two circuits answer different questions: a head could look in all the right places and write nothing useful, or write the right thing from the wrong places, and only the pair together does the job. The same attention pattern can even carry different content if the OV circuit is different. Second, both circuits are **low rank**. The matrix $W_Q W_K^\top$ is $32 \times 32$, but it is a product through an 8-wide space, so its rank is at most 8, and the same holds for $W_V W_O$. A head can use no more than 8 independent directions, both when it compares and when it writes, a real constraint that pushes heads to specialise instead of each doing a little of everything.`,
    },
    { kind: "h", id: "composition", text: "Composition: heads that build on each other" },
    {
      kind: "p",
      md: String.raw`A head in layer 1 reads a [[residual-stream|residual stream]] that layer 0 has already written to. So what a layer-0 head moves through its OV circuit can become the input that a layer-1 head's QK circuit reads, and the earlier head effectively sets up the addresses that the later head looks up. An [[induction-head|induction head]] needs exactly this. At the current word $A$ it must find the earlier place where $A$ occurred and read the word that came next. The key at the word that followed the earlier $A$ must therefore carry the message *the word before me was $A$*, and that can only have been written there by an earlier layer.

The trained model shows this, but it is not tidy. Switching off one head at a time and measuring the copy accuracy, the largest drop comes from layer-0 head 3, which lowers it to 0.359, while the two strong layer-1 heads cost less (0.664 for L1H1 and 0.800 for L1H0). So copying leans on two strong layer-1 heads, and removing L0H3 hurts it most, which fits the idea that L0H3 prepares something the layer-1 heads use, though switching heads off one at a time does not show how. No single head is a clean previous-token head; the best previous-token score of any head is 0.319. The textbook picture of two neat heads is a good guide to what to look for, and the trained weights are messier than it.`,
    },
  ],
  takeaways: [
    "Queries and keys interact only through the score, by way of one matrix $W_Q W_K^\\top$: the QK circuit, which says where to look.",
    "Values and the output projection combine only to decide what is written back, through $W_V W_O$: the OV circuit, which says what to move.",
    "The rank of each circuit is capped by the head width, 8 here, which is why heads specialise.",
    "A later head reads what an earlier head wrote into the residual stream, which is how an induction head is built from two layers.",
    "In the trained model copying leans on two strong layer-1 heads and on layer-0 head 3, with no single clean previous-token head.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "You want to know which words a head pushes into the output when it reads a given word. Which circuit do you inspect?",
      options: [
        {
          md: "The OV circuit, $W_V W_O$",
          correct: true,
          why: "It is the map from what is held at a position to what is written when that position is read. The QK circuit only tells you which positions get read.",
        },
        {
          md: "The QK circuit, $W_Q W_K^\\top$",
          why: "That one gives a score for each pair of positions, so it says where the head looks, not what it carries back.",
        },
        {
          md: "Either one, since they are the same matrix in a different basis",
          why: "They are different matrices built from different factors. They are connected only through the attention weights.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "A layer-1 head can only use what a layer-0 head found if something carries it from one to the other. What is it?",
      options: [
        {
          md: "The residual stream: the layer-0 head's output was added to it, and the layer-1 head reads it",
          correct: true,
          why: "Each head adds its result to the stream, and every later head's queries, keys and values are computed from that stream, so earlier writes become later inputs.",
        },
        {
          md: "A direct link between the two heads' weight matrices",
          why: "The weights of different heads are separate. The only meeting place is the vector that flows between layers.",
        },
        {
          md: "The causal mask, which passes information down from one layer to the next",
          why: "The mask only decides which positions a score may use. It carries nothing between layers.",
        },
      ],
    },
    {
      id: "q3",
      prompt: "A head's $32 \\times 32$ matrix $W_Q W_K^\\top$ has rank at most 8. What does that limit?",
      options: [
        {
          md: "How many independent directions the head can compare when it scores a pair of positions",
          correct: true,
          why: "The product goes through an 8-wide space, so it can use at most 8 independent directions of the width-32 vectors. Everything else in them is invisible to this head's scores.",
        },
        {
          md: "How many positions the head can look at",
          why: "That depends on the context length. Rank is about the number of independent directions compared, not positions.",
        },
        {
          md: "How many words it can copy at once",
          why: "Copying is decided by the OV side and the attention weights. The rank of the QK product does not count words.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`A head of width 1 has $W_Q = \begin{pmatrix}1\\2\end{pmatrix}$ and $W_K = \begin{pmatrix}3\\-1\end{pmatrix}$, with $q = xW_Q$ and $k = xW_K$. What is the score $q_i \cdot k_j$ (before any scaling) for $x_i = (2, 1)$ and $x_j = (1, 4)$?`,
      answer: { type: "number", value: -4, tol: 0.01 },
      hint: String.raw`Compute $q_i = x_i W_Q$ and $k_j = x_j W_K$ first. Both are single numbers.`,
      solution: String.raw`$q_i = 2\cdot 1 + 1\cdot 2 = 4$ and $k_j = 1\cdot 3 + 4\cdot(-1) = -1$, so the score is $4 \times (-1) = -4$. Through the combined matrix, $W_Q W_K^\top = \begin{pmatrix}3 & -1\\6 & -2\end{pmatrix}$ gives $x_i W_{QK} = (12, -4)$, and $(12, -4)\cdot(1, 4) = -4$ as well.`,
    },
    {
      id: "e2",
      prompt: String.raw`Llama 3 8B has width 4096 and head width 128. For one head, the full QK matrix would be $4096 \times 4096$, but it is stored as two factors of $4096 \times 128$. How many times more entries does the full matrix have than the two factors together?`,
      answer: { type: "number", value: 16, tol: 0, abs: 0.001 },
      hint: String.raw`Count $4096^2$, then count two matrices of $4096 \times 128$.`,
      solution: String.raw`The full matrix has $4096^2 = 16{,}777{,}216$ entries and the two factors hold $2 \times 4096 \times 128 = 1{,}048{,}576$, a ratio of $16$. In general it is $d / (2 d_h) = 4096 / 256$. The factored form is a saving, and it is also the reason the product has rank at most 128.`,
    },
    {
      id: "e3",
      prompt: String.raw`A head attends from the current position to three earlier ones with weights $0.7$, $0.2$ and $0.1$. Reading those positions would push the logit of the word *tin* by $+4$, $-1$ and $0$ through the OV circuit. By how much does the head push the logit of *tin* in total?`,
      answer: { type: "number", value: 2.6, tol: 0.01 },
      hint: "The head's output is a weighted sum of what each position would write, so the effect on a logit is the same weighted sum.",
      solution: String.raw`$0.7 \times 4 + 0.2 \times (-1) + 0.1 \times 0 = 2.8 - 0.2 = 2.6$. Because the attention weights multiply the OV effects, a head that puts nearly all its weight on one position pushes the output almost exactly as that position's OV effect says.`,
    },
  ],
  readings: [
    {
      title: "A mathematical framework for transformer circuits",
      authors: "Elhage et al.",
      year: 2021,
      url: "https://transformer-circuits.pub/2021/framework/index.html",
      why: "Splits a head into its QK and OV matrices, bounds their rank, and shows how heads in different layers combine.",
    },
    {
      title: "In-context learning and induction heads",
      authors: "Olsson et al.",
      year: 2022,
      url: "https://arxiv.org/abs/2209.11895",
      why: "Induction heads found in real models and the evidence that they matter for in-context learning.",
    },
    {
      title: "Interpretability in the wild: a circuit for indirect object identification in GPT-2 small",
      authors: "Wang, Variengien, Conmy, Shlegeris, Steinhardt",
      year: 2022,
      url: "https://arxiv.org/abs/2211.00593",
      why: "A full circuit built from several heads of GPT-2 small, followed one head at a time.",
    },
  ],
  source: { smileyId: "c10", files: ["tutorlessons4.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
