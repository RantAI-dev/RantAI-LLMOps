import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley b5; files: tutorlessons-x.js (everything is inline in that file)
 * concepts, in order:
 *  1) lesson b3 predicted from a fixed window; a recurrent network removes the window: it reads one token at a time and carries a
 *     hidden state, h_t = tanh(W h_{t-1} + U x_t + b), p(next) = softmax(V h_t); the same W, U, V at every step so the parameter
 *     count does not depend on the length, and in principle h_t can remember anything; the standard design from about 1990 to 2017
 *  2) heading, the gradient through time: unrolled it is a deep network with one layer per token; back-propagation through time;
 *     dL_T/dh_{T-k} = dL_T/dh_T times the product of the step Jacobians, each diag(1 - h_t^2) W; k multiplications by about the
 *     same matrix; two numbers matter: if the largest singular value of diag(tanh') W is below one at every step (and since tanh's
 *     slope is at most one, ||W|| < 1 suffices) the gradient vanishes geometrically (Pascanu, Mikolov, Bengio 2013), and a largest
 *     singular value above one is necessary, not sufficient, for explosion; the long-run rate is the spectral radius rho, product
 *     behaves like rho^k; they differ for a non-symmetric matrix, so a gradient can grow a few steps before rho^k takes over; the
 *     argument goes back to Bengio, Simard, Frasconi (1994)
 *  3) figure b5-bptt: at rho = 0.9 a vanilla RNN's gradient is down by many orders of magnitude within fifty steps; a linear RNN
 *     with rho above one explodes, tracking rho^k; with tanh a large rho saturates the state and the gradient still vanishes: the two
 *     failures are one product on different sides of one
 *  4) heading, two fixes: gradient clipping cures explosion (rescale g to length c when ||g|| > c; direction kept, size capped;
 *     every transformer run still clips, norm about 1); vanishing needs a new architecture: the LSTM (Hochreiter, Schmidhuber 1997;
 *     forget gate Gers et al. 2000) keeps a cell c_t updated by addition, c_t = f c_{t-1} + i g, h_t = o tanh(c_t); along the cell
 *     d c_t / d c_{t-1} = diag(f), no matrix, no squashing; f near 1 keeps the gradient; forget-gate bias 0 gives gates near 0.5,
 *     the LSTM forgets about as fast as the RNN; at 3 they sit near 0.95; initialising the bias to 1 or more is standard practice
 *  5) aside: the GRU (Cho et al. 2014) merges cell and hidden state, two gates, h_t = (1 - z) h_{t-1} + z h~_t, an interpolation
 *     and so additive, a quarter fewer parameters; a residual connection is the same trick across layers rather than time
 *  6) code: gradient norms of a rho = 0.9 tanh RNN at k = 1, 10, 25, 50, 80 and an LSTM cell path f^80 with bias 3
 *  7) heading, why recurrence lost: no parallelism over time (h_t needs h_{t-1}; 2,048 tokens are 2,048 dependent steps, in
 *     training too); a fixed-size bottleneck (the whole past in one vector); attention was first added to translation RNNs to let
 *     the decoder look back at every input position; the transformer dropped recurrence: every position attends to every earlier
 *     one through a path of length one, all positions of a training sequence at once; cost moved from time steps to the T^2 matrix
 *  8) note: recurrence is back as linear recurrent / state-space models (S4, Mamba, RWKV, gated DeltaNet): fixed state, recurrence
 *     linear in the state so a parallel scan computes a whole sequence at once, gradient healthy by construction (learned decay)
 * exercises (meta): sigma(2)^20 = 0.0790; 0.9^50 = 5.15e-3; LSTM layer with hidden 512 and input 256, four gates each n(n+m)+n =
 * 1,574,912 parameters (a GRU 1,181,184; PyTorch's two bias vectors per gate give 1,576,960)
 * The figure and listing are our own: lib/rnn.ts (exact backward passes, finite-difference tested), and a pure-Python listing that
 * was run (Python 3.12) with the output quoted. The numbers in the text are those asserted in src/modules/learn/rnn.test.ts.
 * Facts (unverified offline): 1990 to 2017 as the era of recurrent models; clip norm of about 1 in transformer runs; the dates
 * and authors of the cited papers (taken from the reading list).
 */
const LISTING = [
  "import math",
  "import random",
  "",
  "rng = random.Random(1)",
  "n, steps = 24, 80",
  "",
  "",
  "def matvec(M, v):",
  "    return [sum(m * x for m, x in zip(row, v)) for row in M]",
  "",
  "",
  "def matTvec(M, v):",
  "    return [sum(M[i][j] * v[i] for i in range(len(M))) for j in range(len(M[0]))]",
  "",
  "",
  "def norm(v):",
  "    return math.sqrt(sum(x * x for x in v))",
  "",
  "",
  "def spectral_radius(M, rounds=400):",
  "    v, total = [rng.gauss(0, 1) for _ in M], 0.0",
  "    for t in range(rounds):",
  "        v = matvec(M, v)",
  "        s = norm(v)",
  "        v = [x / s for x in v]",
  "        if t >= rounds // 2:",
  "            total += math.log(s)",
  "    return math.exp(total / (rounds - rounds // 2))",
  "",
  "",
  "W = [[rng.gauss(0, 1 / math.sqrt(n)) for _ in range(n)] for _ in range(n)]",
  "scale = 0.9 / spectral_radius(W)",
  "W = [[w * scale for w in row] for row in W]      # recurrent matrix with spectral radius 0.9",
  "",
  "h, states = [0.0] * n, []",
  "for _ in range(steps):                           # forward, small random inputs",
  "    h = [math.tanh(a + 0.3 * rng.gauss(0, 1)) for a in matvec(W, h)]",
  "    states.append(h)",
  "",
  "marks = {1, 10, 25, 50, 80}",
  "g = [rng.gauss(0, 1) for _ in range(n)]",
  "g = [x / norm(g) for x in g]                     # a unit gradient at the last state",
  "for k, h in enumerate(reversed(states), 1):      # back through time",
  "    g = matTvec(W, [gi * (1 - hi * hi) for gi, hi in zip(g, h)])",
  "    if k in marks:",
  "        print(f\"k={k:2d}  gradient norm = {norm(g):.1e}\")",
  "",
  "f = 1 / (1 + math.exp(-3.0))                     # a forget gate whose bias is 3",
  "print(f\"forget gate {f:.3f}; its {steps}-step product is {f ** steps:.2f}\")",
].join("\n");

const OUTPUT = [
  "k= 1  gradient norm = 8.7e-01",
  "k=10  gradient norm = 3.5e-02",
  "k=25  gradient norm = 5.9e-04",
  "k=50  gradient norm = 3.7e-07",
  "k=80  gradient norm = 1.5e-10",
  "forget gate 0.953; its 80-step product is 0.02",
].join("\n");

const lesson: Lesson = {
  id: "b5",
  track: "b",
  title: "Before transformers: recurrence and the vanishing gradient",
  blurb: "Over roughly two decades, language models stepped through text one token at a time, passing a state forward. What happens to the gradient in that state accounts for the LSTM, for gradient clipping and for the rise of attention.",
  keywords: ["rnn", "recurrent network", "lstm", "gru", "bptt", "vanishing gradient", "exploding gradient", "forget gate", "gradient clipping"],
  terms: ["rnn", "bptt", "vanishing-gradient", "lstm"],
  prereq: ["a4", "b3"],
  goals: [
    "State a recurrent language model, and express its gradient through time as a chain of step Jacobians multiplied together.",
    "Account for why that product shrinks to nothing or blows up, and judge how large it is from the spectral radius or from the forget gate.",
    "Show how the additive cell path of an LSTM preserves the gradient, and how gradient clipping handles the opposite problem.",
    "Give the reasons recurrence held back parallel training and long-range memory, which is what made attention appealing.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`In lesson b3 the next token was predicted from a window of fixed size. A [[rnn|recurrent network]] has no such window. It consumes the text token by token and keeps a hidden state that it passes along:
$$h_t = \tanh(W h_{t-1} + U x_t + b), \qquad p(x_{t+1}\mid x_{\le t}) = \mathrm{softmax}(V h_t).$$
Every step reuses the same $W$, $U$ and $V$, so the parameter count stays put whatever the length of the text, and in principle $h_t$ could retain anything seen since the start. From around 1990 to 2017, neural language models, machine translators and speech recognisers were typically designed this way.`,
    },
    { kind: "h", id: "the-gradient-through-time", text: "The gradient through time" },
    {
      kind: "p",
      md: String.raw`Training starts by unrolling the loop into a deep network with a layer per token, and then sending gradients backwards through it, a procedure named [[bptt|back-propagation through time]]. Consider the loss at step $T$: it reaches $h_{T-k}$ only along the chain $h_{T-k} \to h_{T-k+1} \to \dots \to h_T$, so
$$\frac{\partial L_T}{\partial h_{T-k}} = \frac{\partial L_T}{\partial h_T}\prod_{t=T-k+1}^{T} \frac{\partial h_t}{\partial h_{t-1}}, \qquad \frac{\partial h_t}{\partial h_{t-1}} = \mathrm{diag}\big(1 - h_t^2\big)\,W.$$
Here $\partial h_t/\partial h_{t-1}$ is a Jacobian, the matrix of all the partial derivatives of one step's output with respect to its input. The largest singular value of a matrix is the most it can stretch any vector in a single multiplication, and the spectral radius, its largest eigenvalue by absolute value, says what happens to a vector multiplied again and again. So the gradient is $k$ products with almost the same matrix, and two quantities describing that matrix decide what happens. One is a **guarantee**. Suppose the biggest singular value of $\mathrm{diag}(\tanh')\,W$ is under one at every step (tanh never has slope above one, so $\lVert W\rVert_2 < 1$ already ensures it). Then each step makes every vector shorter and the gradient dies off geometrically, which is the sufficient condition given by Pascanu, Mikolov and Bengio (2013). A biggest singular value above one is required for an explosion but does not by itself cause one. The other quantity is the **long-run rate**, the spectral radius $\rho$, meaning the largest eigenvalue by absolute value, because across many steps the product scales roughly as $\rho^k$. When the matrix is not normal (symmetric ones are) the two quantities disagree, and the gradient may grow for a few steps even though $\rho < 1$, until $\rho^k$ takes charge. This line of reasoning dates back to Bengio, Simard and Frasconi (1994).`,
    },
    { kind: "figure", id: "b5-bptt" },
    {
      kind: "p",
      md: String.raw`At the default $\rho = 0.9$, the tanh RNN's gradient 50 steps back is roughly $10^{-7}$ times its value at the final step, and roughly $10^{-10}$ times after 80. Events that far in the past have effectively no influence on how the weights move. Set the RNN to **linear** and raise $\rho$ above one, and the gradient blows up, tracking the dotted $\rho^k$ line. With tanh, a big $\rho$ pushes units into saturation, where tanh is nearly flat, and that usually keeps the gradient from exploding, though not reliably: at large $\rho$ a tanh RNN can turn chaotic and its gradient can still grow. The two failures are the same product falling on opposite sides of one.`,
    },
    { kind: "h", id: "two-fixes-one-for-each-side", text: "Two fixes, one for each side" },
    {
      kind: "p",
      md: String.raw`**Exploding** gradients are met with a crude but effective cure, [[gradient-clipping|gradient clipping]]: if $\lVert g\rVert > c$, scale $g$ down to length $c$. Direction survives and magnitude is limited, so one unlucky batch that might have flung the weights far across the loss surface barely matters. Transformer training runs still apply it, commonly with a norm limit near 1.`,
    },
    {
      kind: "p",
      md: String.raw`**Vanishing** gradients call for a different architecture. The [[lstm|LSTM]] (Hochreiter and Schmidhuber, 1997; Gers and colleagues added the forget gate in 2000) holds a second state, the cell $c_t$, and changes it by **addition**:
$$f_t, i_t, o_t = \sigma(\cdot),\quad g_t = \tanh(\cdot),\quad c_t = f_t \odot c_{t-1} + i_t \odot g_t,\quad h_t = o_t \odot \tanh(c_t).$$
Along the cell, $\partial c_t/\partial c_{t-1} = \mathrm{diag}(f_t)$, with no weight matrix and no squashing involved. Should the network learn to keep $f \approx 1$ on whatever must be remembered, the gradient travels back that route nearly intact. Slide the **forget-gate bias** in the figure. At 0 the gates hover around 0.5, so the LSTM loses information even faster than the RNN does, leaving a gradient of about $10^{-15}$ after 80 steps. At 3 they hover around 0.95, and 80 steps back the gradient is still about 0.1, roughly nine orders of magnitude above the RNN. The dashed line is what one typical gate, the mean forget gate, would leave after $k$ steps, and it is only a rough guide: it ends near 0.015, below the real curve, because the real gates differ from unit to unit and step to step and the full gradient also flows through the other paths. Initialising the bias at 1 or higher is routine for precisely that reason.`,
    },
    {
      kind: "callout",
      tone: "aside",
      title: "The GRU is the same idea with fewer parts",
      md: String.raw`The GRU (Cho et al., 2014) fuses the cell with the hidden state and gets by with two gates, not three: $h_t = (1 - z_t) \odot h_{t-1} + z_t \odot \tilde h_t$. This blend is once more an additive update, and it costs a quarter fewer parameters. The residual connection, which a later lesson meets, applies the same idea between layers rather than between time steps.`,
    },
    {
      kind: "p",
      md: "This program runs the experiment in plain Python with nothing to install. It rescales a random 24 by 24 matrix to spectral radius 0.9, runs a tanh RNN forwards, sends a unit gradient backwards, and ends by printing the forget-gate product. Python 3.12 ran it and printed:\n\n```python\n" + LISTING + "\n```\n\n```text\n" + OUTPUT + "\n```\n\nThe values differ somewhat from the figure's. The matrix and inputs are different random draws, and the listing multiplies by one gate value, $\\sigma(3) = 0.953$, for every unit, which leaves about 2 % at step 80. The figure's LSTM has its own gate for each unit and each step, and its gradient also flows through the gates and the other paths, so it is not simply one gate value raised to the 80th power; the figure ends near 0.1 where the listing ends near 2 %. The picture still agrees: the RNN's norm collapses by many orders of magnitude in well under a hundred steps, while a forget gate near one holds on to a useful share.",
    },
    { kind: "h", id: "why-recurrence-lost", text: "Why recurrence lost" },
    {
      kind: "p",
      md: String.raw`LSTMs did the job. They ran early neural translators and many of the language models built around 2015. Two limitations were left, and neither concerns gradients.

- **No parallelism across time.** Step $t$ has to wait for $h_{t-1}$, so a 2,048-token sequence means 2,048 steps in a strict chain, during training as well as use. A GPU prefers thousands of independent multiplications simultaneously, and a recurrent network feeds it one small product after another.
- **A fixed-size bottleneck.** All that the model knows of the past has to be squeezed into one vector $h_t$ of a few thousand numbers, no matter how much past there is. Attention was first bolted onto translation networks like these so that the decoder could consult every input position rather than a lone summary.`,
    },
    {
      kind: "p",
      md: String.raw`The transformer got rid of recurrence entirely. Each position reaches every earlier one directly, along a path one step long instead of $k$ steps, and the positions of a training sequence are all processed together. The expense shifted from sequential steps to the $T^2$ attention matrix, the trade-off lesson b4 laid out.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "Recurrence has come back",
      md: String.raw`Linear recurrent and state-space models, among them S4, Mamba, RWKV and gated DeltaNet, hold a state of fixed size yet make the update **linear** in that state. That lets a parallel scan process an entire sequence in one go, and the gradient is healthy by design, since the transition is a learned decay, which plays a role similar to a forget gate.`,
    },
  ],
  takeaways: [
    "Because an RNN applies a single transition repeatedly, the backward pass through the unrolled steps multiplies the gradient by the same kind of Jacobian $k$ times over.",
    "The product scales like $\\rho^k$: it vanishes when $\\rho$ is below one and can explode above one, and tanh's slope only adds to the shrinkage.",
    "Clipping tackles explosion. Vanishing is tackled by an additive path, whether the LSTM cell, the GRU blend or a residual connection, and the forget gate sets how fast things decay.",
    "In the end gradients restrained recurrence less than its sequential steps and fixed-size state did, and attention removes both at the cost of a $T^2$ matrix.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "What lets an LSTM's cell state pass gradient across many steps, which a plain RNN's hidden state fails to do?",
      options: [
        {
          md: "Thanks to the additive update, each step multiplies by the forget gate and nothing else",
          correct: true,
          why: "$\\partial c_t/\\partial c_{t-1} = \\mathrm{diag}(f_t)$, with no weight matrix and no squashing. When $f$ is near one the product stays near one across many steps, while the RNN's product of $W\\,\\mathrm{diag}(\\tanh')$ decays unless it is tuned with great precision.",
        },
        {
          md: "Its gates clip the gradient, which prevents both vanishing and exploding",
          why: "A gate multiplies by something between 0 and 1, which can never revive a gradient that has gone. Clipping belongs to the optimiser and only works against explosion.",
        },
        {
          md: "It has a wider hidden state, so the gradient is diluted less",
          why: "Width leaves the structure of the product unchanged, and a wide plain RNN vanishes equally well. In the figure both networks have the same width, 24.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "Of the two failures in the backward pass through the unrolled steps, which does gradient clipping repair?",
      options: [
        {
          md: "Explosion: it limits the norm and preserves the direction",
          correct: true,
          why: "Where each Jacobian stretches vectors, a few steps can inflate the gradient hugely, and clipping defuses that. It cannot conjure a gradient that has already vanished.",
        },
        {
          md: "Vanishing: it scales tiny gradients up towards the threshold",
          why: "Clipping can only shrink: $g\\cdot\\min(1, c/\\lVert g\\rVert)$ does not touch a small gradient, so $10^{-20}$ remains $10^{-20}$.",
        },
        {
          md: "Both, by normalising each gradient to length c",
          why: "That describes gradient normalisation, which would also inflate small noisy gradients. Clipping is deliberately one-sided.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Every unit of an LSTM has its forget gate fixed at $\sigma(2)$ for all steps. Over a 20-step walk back along the cell path, what share of the gradient remains? Give 3 decimal places.`,
      answer: { type: "number", value: 0.07898003, tol: 0, abs: 0.0006 },
      hint: String.raw`On the cell path each step multiplies by $f$, where $\sigma(2) = 1/(1+e^{-2})$.`,
      solution: String.raw`$\sigma(2) = 0.8808$, and $0.8808^{20} = 0.0790$. Raise the bias to 3 and $\sigma(3) = 0.9526$, so the same 20 steps preserve $0.378$, which explains why forget biases are normally initialised high.`,
    },
    {
      id: "e2",
      prompt: String.raw`Take a linearised RNN whose recurrent matrix has spectral radius $\rho = 0.9$. Compared with the gradient at the final step, roughly how much is the gradient reaching back 50 steps scaled by? Write it as 5.2e-3.`,
      answer: { type: "number", value: 0.005153775, tol: 0.02, unit: "×" },
      hint: String.raw`$\rho^k$.`,
      solution: String.raw`$0.9^{50} = 5.2 \times 10^{-3}$. Since tanh's slope is below one at each step, the real network fares worse: at $k = 50$ the figure's RNN with $\rho = 0.9$ sits several orders of magnitude lower still.`,
    },
    {
      id: "e3",
      prompt: String.raw`Count the parameters of one LSTM layer whose hidden size is 512 and whose input size is 256. Treat it as four gates, each with a weight matrix acting on $[h_{t-1}; x_t]$ plus a bias vector.`,
      answer: { type: "number", value: 1574912, tol: 0, abs: 0.5, unit: "parameters" },
      hint: String.raw`Each gate has $n(n + m) + n$ parameters, and there are four.`,
      solution: String.raw`One gate: $512 \times (512 + 256) + 512 = 393{,}216 + 512 = 393{,}728$. Four gates: $1{,}574{,}912$. A GRU, with three, has $1{,}181{,}184$. Counts reported by libraries can follow other conventions: nn.LSTM in PyTorch stores two bias vectors for every gate, adding $4 \times 512$ for a total of $1{,}576{,}960$, the same model with one redundant bias.`,
    },
  ],
  readings: [
    {
      title: "Learning long-term dependencies with gradient descent is difficult",
      authors: "Bengio, Simard, Frasconi",
      year: 1994,
      url: "https://ieeexplore.ieee.org/document/279181",
      why: "The founding analysis: holding information reliably and learning to hold it by gradient descent work against each other.",
    },
    {
      title: "Long short-term memory",
      authors: "Hochreiter, Schmidhuber",
      year: 1997,
      url: "https://doi.org/10.1162/neco.1997.9.8.1735",
      why: "The constant error carousel, meaning the additive path, with the gates built around it.",
    },
    {
      title: "On the difficulty of training recurrent neural networks",
      authors: "Pascanu, Mikolov, Bengio",
      year: 2013,
      url: "https://arxiv.org/abs/1211.5063",
      why: "Conditions on the spectral radius for vanishing and exploding gradients, together with the argument for norm clipping.",
    },
    {
      title: "Learning phrase representations using RNN encoder-decoder for statistical machine translation",
      authors: "Cho et al.",
      year: 2014,
      url: "https://arxiv.org/abs/1406.1078",
      why: "Introduces the GRU, together with the encoder-decoder bottleneck that attention was later added to remove.",
    },
  ],
  source: { smileyId: "b5", files: ["tutorlessons-x.js"], mode: "adapted" },
};

export default lesson;
