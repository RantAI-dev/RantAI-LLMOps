import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley a1; files: tutorlessons.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) a language model is, at the bottom, lists of numbers multiplied by tables of numbers and summed; hundreds of billions
 *     of times per answer; the numbers in the grids are learned in training, not set by hand (the architecture itself is designed)
 *  2) figure a1-dot: sum of the pairwise products of two equal-length lists
 *  3) that number is the dot product: large positive when the lists point the same way, near zero when unrelated, negative
 *     when opposed; "a model looks for X" means a dot product between what it holds and what it seeks
 *  4) heading: a matrix = a stack of weight lists, one per row; matrix x vector = one dot product per row, gathered into a
 *     new vector; 6 numbers in, 4 out; the matrix decides the length and what each output measures
 *  5) figure a1-matmul
 *  6) aside: real sizes: a 4-billion-parameter model is a few hundred matrices; a 2,560 x 2,560 matrix is 6.5 million
 *     numbers; Qwen3-4B has 36 layers. // unverified offline: Smiley says the 2,560 x 2,560 matrix is "one of three matrices
 *     in one of 36 layers" of Qwen3-4B, but Qwen3-4B's attention and MLP matrices are not all square; this version only
 *     claims hidden width 2,560 and 36 layers, and says a *square* 2,560 x 2,560 matrix would hold 6,553,600 numbers
 *  7) heading: matrices are linear: stretch, rotate, shear, flatten yes; bend no; the product of two matrices is a matrix, so
 *     a stack is no more expressive than one
 *  8) figure a1-space
 *  9) this limit is why lesson 2 exists: exactly one component introduces the bend
 * Smiley product reference dropped: the "unlocks" button into its Explore view (no LLMOps equivalent).
 */
const lesson: Lesson = {
  id: "a1",
  track: "a",
  title: "Numbers in, numbers out",
  blurb:
    "Underneath, a model is a huge pile of multiplications and additions put in a carefully found sequence. This lesson introduces the smallest block of that sequence.",
  keywords: ["vector", "matrix", "dot product", "linear algebra", "linear map", "weights"],
  terms: ["tensor", "parameter"],
  prereq: [],
  goals: [
    "Work out a dot product on paper and interpret whether it comes out positive, near zero or negative.",
    "Multiply a matrix by a vector row by row, and tell the size of the answer from the matrix's dimensions.",
    "Argue that a pair of linear layers back to back can always be replaced by a single layer.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Strip a language model down and what is left is arithmetic you already know. Lists of numbers are multiplied by grids of numbers, and the products are added up. A single answer takes hundreds of billions of these steps, which is why the work needs specialised hardware. What makes the result interesting is the numbers inside those grids: they were learned in training rather than set by hand. The step itself is what you can play with below.`,
    },
    { kind: "figure", id: "a1-dot" },
    {
      kind: "p",
      md: String.raw`This single number is the **dot product**, and its sign and size act as a similarity score. A big positive result means the two lists lean the same way, a result near zero means they have nothing to do with each other, and a negative result means they lean in opposite directions. Whenever a later lesson says a model "searches for" something, a dot product between what the model is holding and what it is after is what happens underneath.`,
    },
    { kind: "h", id: "a-matrix-is-many-dot-products", text: "A matrix is many dot products" },
    {
      kind: "p",
      md: String.raw`Stack several weight lists on top of each other and you have a [[tensor|matrix]], one list per row. To multiply the matrix by a vector, take the dot product of the vector with each row in turn and collect the results as the entries of a fresh vector. Feed in six numbers, get four back. Both the length of the output and the meaning of each output number are set by the matrix.`,
    },
    { kind: "figure", id: "a1-matmul" },
    {
      kind: "callout",
      tone: "aside",
      title: "How big do real matrices get?",
      md: String.raw`A model with four billion [[parameter|parameters]] is built from a few hundred weight matrices. Qwen3-4B, for example, has 36 layers and a hidden width of 2,560, so its matrices have 2,560 as one of their sides. A square $2560 \times 2560$ matrix on its own would hold 6,553,600 numbers, about six and a half million.`,
    },
    { kind: "h", id: "the-limit-of-a-matrix", text: "The limit of a matrix" },
    {
      kind: "p",
      md: String.raw`A matrix acts on its input in a restricted way: it is *linear*. It can stretch space, rotate it, shear it, or squash it flat, but it cannot bend anything. A second fact follows. Multiplying two matrices together gives yet another matrix, so a pile of matrices with nothing between them is no more expressive than a single one.`,
    },
    { kind: "figure", id: "a1-space" },
    {
      kind: "p",
      md: String.raw`[The next lesson](/learn/a2) exists because of this limit. Something else must make a bend possible, and in a neural network exactly one component takes on that role.`,
    },
  ],
  takeaways: [
    "The dot product pairs up two equal-length lists, multiplies each pair and sums the results: it is big and positive for lists that agree, close to zero for unrelated lists, and negative for lists that disagree.",
    "Multiplying a matrix by a vector takes one dot product for every row, so the answer has as many entries as the matrix has rows.",
    "Most of a model's size is matrices; a single square 2,560 × 2,560 one already contains about 6.55 million numbers.",
    "Chaining linear maps yields another linear map, so extra layers add no power unless something non-linear separates them.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "Two matrices are applied in sequence with no other operation separating them. Is there anything the pair can do that a lone matrix cannot?",
      options: [
        {
          md: "No: the pair is exactly one matrix in disguise",
          correct: true,
          why: "Multiplying two matrices produces a matrix, so the second layer can be folded into the first. Extra depth with nothing non-linear in between adds no expressive power, and providing that missing ingredient is the job of activations.",
        },
        {
          md: "Draw a curved decision boundary",
          why: "Composing straight-line maps still gives a straight-line map, and the points it sends to zero form a flat sheet. Getting a curve takes another ingredient, namely the activation.",
        },
        {
          md: "Cope with inputs of varying size by using a separate matrix for each size",
          why: "The shapes have to match up the same way with one matrix or with two, so stacking leaves the allowed input lengths exactly as they were.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "Take a matrix with 4 rows and 6 columns and multiply it by a six-entry vector. How many separate dot products does that involve?",
      options: [
        {
          md: "Four: one per row",
          correct: true,
          why: "The six-entry input meets each row exactly once, and the four resulting sums are the four entries of the output.",
        },
        {
          md: "Six: one per entry of the input",
          why: "The length of the input decides how many terms each dot product has, not how many dot products there are.",
        },
        {
          md: "24: one per number in the matrix",
          why: "That is the count of single multiplications. They are bundled into four sums, and a dot product is a whole sum, not an individual product.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Take the weight row $w = (0.4, -0.2, 0.7, 0.1)$ and the input vector $x = (1.5, 2, -1, 3)$. Evaluate the dot product $w \cdot x$.`,
      answer: { type: "number", value: -0.2, tol: 0, abs: 0.0005 },
      hint: "Line the two lists up, multiply the entries that share a position, and total the results.",
      solution: String.raw`The four products are $0.4 \cdot 1.5 = 0.6$, $-0.2 \cdot 2 = -0.4$, $0.7 \cdot (-1) = -0.7$ and $0.1 \cdot 3 = 0.3$. Their sum is $0.6 - 0.4 - 0.7 + 0.3 = -0.2$. The total is slightly negative, so the lists lean a little away from each other.`,
    },
    {
      id: "e2",
      prompt: String.raw`Applying a square $2560 \times 2560$ weight matrix to a vector (2,560 is the hidden width of Qwen3-4B) takes 2,560 dot products, each over 2,560 pairs. Count the multiplications.`,
      answer: { type: "number", value: 6553600, tol: 0, abs: 0.5, unit: "multiplications" },
      hint: "Each entry of the matrix is multiplied once.",
      solution: String.raw`There are 2,560 rows and every row costs 2,560 multiplications, so the total is $2560 \times 2560 = 6{,}553{,}600$. The same number counts the matrix's parameters, because each weight takes part exactly once for a given input.`,
    },
    {
      id: "e3",
      prompt: String.raw`Let $A = \begin{pmatrix}1 & 2\\ 0 & 1\end{pmatrix}$ and $B = \begin{pmatrix}2 & 0\\ 1 & 1\end{pmatrix}$. Doing $A$ first and $B$ second is the same as the single matrix $M = BA$. Find the entry of $M$ in the second row and second column.`,
      answer: { type: "number", value: 3, tol: 0, abs: 0.5 },
      hint: String.raw`Take the second row of $B$ and the second column of $A$, and form their dot product.`,
      solution: String.raw`The second row of $B$ is $(1, 1)$ and the second column of $A$ is $(2, 1)$, which gives $1 \cdot 2 + 1 \cdot 1 = 3$. Written out in full, $M = \begin{pmatrix}2 & 4\\ 1 & 3\end{pmatrix}$. One matrix reproduces the effect of both, which shows why stacking linear layers adds nothing.`,
    },
  ],
  readings: [
    {
      title: "Deep Learning, chapter 2: Linear Algebra",
      authors: "Goodfellow, Bengio, Courville",
      year: 2016,
      url: "https://www.deeplearningbook.org/contents/linear_algebra.html",
      why: "A careful treatment of the vectors, matrices and products used here, written in the conventions most papers adopt.",
    },
    {
      title: "Linear Algebra and Learning from Data",
      authors: "Strang",
      year: 2019,
      url: "https://math.mit.edu/~gs/learningfromdata/",
      why: "Presents matrix multiplication from the column side and from the row side, both of which you meet when reading model code.",
    },
  ],
  source: { smileyId: "a1", files: ["tutorlessons.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
