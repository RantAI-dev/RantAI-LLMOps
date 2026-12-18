import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley a8; files: tutorlessons-x.js (everything is inline in that file)
 * concepts, in order: why depth breaks signal and gradient (variance arithmetic); one layer, Var(z) = n sigma^2 Var(x); the Xavier, He
 * and transformer scales; figure a8-depth; normalisation (batch, layer, RMS) and scale invariance; residual connections; dropout,
 * weight decay vs AdamW, gradient clipping; language-model instabilities (loss spikes, output logit drift and z-loss, attention logit
 * growth and QK-norm, soft-capping); listing (rewritten with other names, NOT executed: no numpy here, so the lesson gives orders of
 * magnitude from the variance rule instead of printed output); the step-0 / tiny-batch / learning-rate / curves checklist; figure
 * a8-curves; a healthy curve is necessary, not sufficient.
 * Facts (unverified offline, recalled from papers and model cards): GPT-2 init 0.02 and 1/sqrt(N) residual scaling; PaLM z-loss 1e-4;
 * Qwen3 and OLMo 2 QK-norm; Gemma 2 soft-capping 50 and 30; vocabulary 151,936.
 * Smiley product references to other lessons are turned into plain statements.
 */

const SCALE_CHECK = [
  "import numpy as np",
  "",
  "gen = np.random.default_rng(7)",
  "width, layers = 64, 20",
  "x0 = gen.normal(size=(128, width))",
  "",
  "for label, sd in [(\"0.01\", 0.01), (\"Xavier\", width ** -0.5), (\"He\", (2 / width) ** 0.5)]:",
  "    h = x0",
  "    for _ in range(layers):",
  "        W = gen.normal(0.0, sd, size=(width, width))",
  "        h = np.maximum(h @ W, 0.0)  # one ReLU layer",
  "    print(f\"{label:>7}: std after {layers} layers = {h.std():.2g}\")",
  "",
  "",
  "def rms_norm(h, gain, eps=1e-6):",
  "    scale = np.sqrt(np.mean(h * h, axis=-1, keepdims=True) + eps)",
  "    return gain * h / scale",
  "",
  "",
  "def adamw_update(w, g, m, v, t, lr=3e-4, beta1=0.9, beta2=0.95, decay=0.1, eps=1e-8):",
  "    m[:] = beta1 * m + (1 - beta1) * g",
  "    v[:] = beta2 * v + (1 - beta2) * g * g",
  "    step = (m / (1 - beta1 ** t)) / (np.sqrt(v / (1 - beta2 ** t)) + eps)",
  "    w -= lr * (step + decay * w)  # the decay acts on w itself, so sqrt(v) never divides it",
  "",
  "",
  "def clip_by_norm(grads, limit=1.0):",
  "    total = np.sqrt(sum(float((g * g).sum()) for g in grads))",
  "    shrink = min(1.0, limit / (total + 1e-12))",
  "    return [g * shrink for g in grads], total",
].join("\n");

const lesson: Lesson = {
  id: "a8",
  track: "a",
  title: "Keeping a run healthy: initialisation, normalisation, regularisation",
  blurb:
    "A deep network trains only when the forward signal and the backward gradient keep a sensible size at every layer. Left alone they seldom do, and a handful of habits fix that.",
  keywords: [
    "initialisation",
    "initialization",
    "xavier",
    "kaiming",
    "rmsnorm",
    "batch norm",
    "layer norm",
    "adamw",
    "dropout",
    "gradient clipping",
    "weight decay",
    "glorot",
    "he",
    "loss curve",
    "babysitting",
  ],
  terms: ["normalisation", "weight-decay", "dropout", "gradient-clipping"],
  prereq: ["a4", "a6", "a7"],
  goals: [
    "Work out how a layer changes the variance of its signal, and from that obtain the Xavier and He weight scales.",
    "State which axis batch norm, layer norm and RMSNorm each average along, and why language models choose RMSNorm.",
    "Explain why AdamW applies weight decay apart from the gradient, and what risk dropout and gradient clipping each address.",
    "Read a run's training and held-out loss curves and decide between a bad step size, over-fitting, a data bug, and a healthy run.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Lesson 4 covered how a gradient is obtained and lesson 6 how a step is taken. Nothing in either lesson tells you if the gradient that gets back to the lowest layer of a deep network can be *used*; for most of the early history of the field it could not, and networks of more than a few layers would not train. The reason is plain arithmetic with variances, nothing deeper.`,
    },
    { kind: "h", id: "one-layer-where-the-variance-goes", text: "One layer: what happens to the variance" },
    {
      kind: "p",
      md: String.raw`Take a linear layer $z_j = \sum_{i=1}^{n} x_i W_{ij}$ whose inputs have variance $\mathrm{Var}(x)$ and whose weights are independent with zero mean and variance $\sigma^2$. The $n$ terms in the sum each add variance $\sigma^2\mathrm{Var}(x)$, which gives
$$\mathrm{Var}(z) = n\,\sigma^2\,\mathrm{Var}(x).$$
That multiplier $n\sigma^2$ appears again at each further layer. Through $L$ layers the standard deviation is scaled by $(n\sigma^2)^{L/2}$, and the backward pass, which multiplies by $W^\top$, accumulates the same factor in the other direction. When $n\sigma^2$ strays from 1, the signal either dies away or blows up geometrically.`,
    },
    {
      kind: "p",
      md: String.raw`- **Xavier or Glorot** (2010): $\sigma^2 = 2/(n_{in}+n_{out})$, a compromise between forward and backward passes, which is $1/n$ when a layer is square (the figure uses $1/n$). Fits tanh, which behaves almost like the identity around zero.
- **He** (2015): $\sigma^2 = 2/n$. ReLU discards the negative half of its input, so the second moment is halved, and the weights must make up for it with a factor of two.
- **Transformers** typically take a small constant scale (0.02 in GPT-2) and in addition start each residual branch's output projection with its scale divided by $\sqrt{2L}$, because $2L$ branches all write into a single stream.`,
    },
    { kind: "figure", id: "a8-depth" },
    {
      kind: "p",
      md: String.raw`Start from weights drawn from $N(0, 0.01^2)$, a popular recipe before 2010. At $n = 64$ each layer shrinks the standard deviation by $0.01 \times 8 = 0.08$, so around layer 20 the activations sit near $10^{-22}$, and the gradient decays identically on its way back down. Move to Xavier and tanh stays roughly level, drifting down only slowly. Then change to ReLU: Xavier now falls short by $\sqrt 2$ per layer, and He's scale restores it. Finally raise the gain on tanh and ever more units crowd toward $\pm 1$. This is **saturation**. There tanh is almost flat, so the gradient vanishes from the opposite cause.`,
    },
    { kind: "h", id: "normalisation-stop-relying-on-the-starting-scale", text: "Normalisation: do not rely on the initial scale" },
    {
      kind: "p",
      md: String.raw`A well-chosen scale is correct only at the first step and drifts once the weights start to move. A [[normalisation|normalisation]] layer puts the scale right again on every step. The variants differ in **the axis along which they compute statistics**:

- **Batch norm** (Ioffe and Szegedy, 2015) standardises every feature using all the examples in the batch. It is excellent for convolutional image networks and clumsy for text, since its statistics hinge on the batch composition, on padding, and on running averages that must be stored for inference.
- **Layer norm** (proposed by Ba, Kiros and Hinton in 2016) works on one example at a time and uses the mean and spread of that example's own features: centre them, divide by the standard deviation, and apply a trained gain and offset.
- **RMSNorm** (proposed by Zhang and Sennrich in 2019) leaves out both the centring and the bias: $\mathrm{RMSNorm}(x) = g \odot x / \sqrt{\overline{x^2} + \epsilon}$. It costs less, performs as well in practice, and is the common pick in recent open models, where it usually sits ahead of each attention block and each MLP (a few, such as OLMo 2, normalise the outputs of those blocks instead).`,
    },
    {
      kind: "p",
      md: String.raw`In the figure, turn on either norm with the worst starting scale selected: every layer snaps back to unit size and the gradient again reaches layer 1. There is a subtle side effect. A normalised layer is **insensitive to the overall size of its weights**, so the gradient on those weights shrinks in proportion as they grow, and tiny weights receive enormous gradients. The network repairs itself, yet the effective learning rate now hangs on how large the weights are, which explains why weight decay and normalisation are so often treated as a pair.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "Residual connections complete the picture",
      md: String.raw`In a block computing $x + f(x)$ the gradient flows through the $+$ untouched, whatever $f$ does. Normalisation keeps each $f$ at a sensible scale, and the residual path means that even a poorly scaled $f$ cannot stop the signal. Transformers stack blocks that use both.`,
    },
    { kind: "h", id: "regularisation-dropout-weight-decay-clipping", text: "Regularisation: dropout, weight decay and clipping" },
    {
      kind: "p",
      md: String.raw`- **[[dropout|Dropout]]** (Srivastava et al., 2014) randomly switches off each activation, with probability $p$ during training, and scales the ones that survive by $1/(1-p)$. Nothing can lean on a single unit, and the expected activation matches what happens at inference. Large pretraining runs, where each token is seen about once, mostly set $p = 0$; fine-tuning on a small dataset still tends to use it.
- **[[weight-decay|Weight decay]]** pulls every weight a little towards zero at each step. Under plain SGD that is equivalent to an L2 penalty. Under Adam it is not, because Adam rescales the gradient by its running magnitude, and a decay term placed in the gradient gets rescaled too, so weights with big gradients hardly decay. **AdamW** (Loshchilov and Hutter, 2019) applies the shrinkage on its own, $w \leftarrow w - \eta(\hat m/(\sqrt{\hat v}+\epsilon) + \lambda w)$, separated out as lesson 6 described. Gains and biases are normally exempt.
- **[[gradient-clipping|Gradient clipping]]** shrinks the entire gradient whenever its norm goes beyond a limit, 1.0 being the customary value: $g \leftarrow g\cdot\min(1, c/\lVert g\rVert)$. It protects against a single batch with a gradient far bigger than the rest, a freak that might otherwise ruin a day of training.`,
    },
    { kind: "h", id: "instability-peculiar-to-language-models", text: "Instabilities specific to language models" },
    {
      kind: "p",
      md: String.raw`Big language-model runs break in ways small networks rarely do. The most familiar is the **loss spike**: partway through, the loss leaps upward, then either recovers or diverges, and the cause is rarely the data alone: PaLM's team rewound about a hundred steps and skipped a few hundred batches, whereas replaying the same batches from a different checkpoint did not spike again. A common root cause is logits growing without bound, in two places, each with a standard safeguard:

- **Output logits.** Cross-entropy only sees differences between logits, so all of them may drift upward together unchecked, which makes the softmax delicate at low precision. PaLM includes a **z-loss**, $10^{-4}\cdot(\log Z)^2$, a tiny extra cost that holds the softmax normaliser $\log Z$ near zero.
- **Attention logits.** The product $q\cdot k$ scales with the sizes of the queries and keys. If it becomes large, attention concentrates on a single position (the entropy collapses), and the gradients disappear along with it. **QK-norm** passes each head's queries and keys through an RMSNorm before the dot product, fixing their size up to a learned gain whatever the weights do. Qwen3 applies it per head, and OLMo 2 to the whole query and key projections.
- **Soft-capping.** Gemma 2 takes another route and squeezes logits through $c\tanh(z/c)$, with $c = 50$ on attention and $c = 30$ on the output, bounding them while remaining smooth.

Lowering the learning rate, lengthening the warm-up and clipping the gradient round out the usual defences.`,
    },
    {
      kind: "p",
      md: "The listing below fits the scale experiment and three of the tools into a few lines of NumPy. It was written for this lesson and was not run, so the numbers after it are predictions from the variance rule, not printed output.",
    },
    { kind: "p", md: "```python\n" + SCALE_CHECK + "\n```" },
    {
      kind: "p",
      md: String.raw`Worked by hand, the three ReLU stacks should finish at about $10^{-25}$, a few times $10^{-4}$, and a number of order $1$ respectively, the same contrast the figure draws. A ReLU output's standard deviation differs from its root mean square by a fixed factor, so only the orders of magnitude are meaningful, not the digits. After the loop come RMSNorm, a single AdamW update and clipping by global norm, as described above.`,
    },
    { kind: "h", id: "babysitting-a-run", text: "Keeping an eye on a run" },
    {
      kind: "p",
      md: String.raw`Nearly every failed run shows signs in its first few hundred steps, if you know what to look for. Practitioners usually go through these in order:

1. **Look at the loss at step 0.** With small random weights a $K$-way classifier predicts close to uniform, so the first loss ought to be about $\ln K$, which is 2.30 for ten classes and 11.93 for a 151,936-token vocabulary. A much larger value points to a bad initialisation or output scale.
2. **Memorise a tiny batch.** Train on ten examples with all regularisation off. The loss has to head almost to zero. If it will not, the fault is in the model or the loss function, and more data cannot cure that.
3. **Sweep the learning rate** briefly. Take the biggest value whose loss still falls smoothly, then go slightly under it.
4. **Plot the training curve and the held-out curve** together from step one, then interpret what you see:`,
    },
    { kind: "figure", id: "a8-curves" },
    {
      kind: "p",
      md: String.raw`Each shape has a conventional diagnosis. A loss that **rises within a few steps and carries on rising** signals a step that is too big. Two curves that **decline together and have not stopped** call for a bigger step or more time. When the training curve **falls beneath the noise floor** and the held-out one rises, the model is over-fitting (lesson 7). Training loss that **hardly shifts**, with the held-out loss ending worse than where it started, usually means a **data bug**, such as misaligned labels, a shuffled column or the wrong file. Both curves **levelling off at the noise floor** together mark a finished run. In the figure the target noise has standard deviation 0.35, so the floor is $0.35^2 = 0.1225$ and the finished run ends just above it.`,
    },
    {
      kind: "callout",
      tone: "warn",
      title: "A good-looking curve is not proof",
      md: String.raw`Training can go perfectly on a dataset that is not the one you believe it is. Only the held-out set and a proper evaluation can show that the model learned what you intended.`,
    },
  ],
  takeaways: [
    "Each linear layer scales the variance by $n\\sigma^2$. Over many layers the factors compound, so a value far from $n\\sigma^2 \\approx 1$ makes the signal vanish or explode geometrically, in both directions.",
    "Xavier ($1/n$) is for tanh; He ($2/n$) is for ReLU, which loses half the second moment. Transformers additionally shrink residual-branch outputs as depth grows.",
    "Normalisation resets the scale at each step: batch norm along the batch, layer norm and RMSNorm along the features of one example. Most recent language models put RMSNorm ahead of each sub-block.",
    "AdamW keeps weight decay clear of Adam's per-weight rescaling, dropout scales what is left by $1/(1-p)$, and clipping puts a ceiling on the gradient norm.",
    "Compare the first loss with $\\ln K$, try to memorise a small batch, and study both loss curves before relying on any run.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "For ReLU networks, why does He initialisation set the weight variance to double the Xavier value?",
      options: [
        {
          md: "ReLU drops about half of its inputs to zero, halving the second moment",
          correct: true,
          why: "When the pre-activation is symmetric with zero mean, $E[\\mathrm{ReLU}(z)^2] = \\tfrac12 E[z^2]$. A doubled weight variance offsets this, giving $n\\sigma^2 \\cdot \\tfrac12 = 1$ at each layer.",
        },
        {
          md: "ReLU networks tend to be deeper, so each layer needs a larger scale",
          why: "Depth only sets the number of times the factor of a single layer is multiplied in; it has no say in the factor's value. A correct factor makes the gain of every layer one, however deep the network.",
        },
        {
          md: "Larger weights prevent ReLU units from starting out dead",
          why: "Whether a unit fires follows from the sign of the value entering it, and rescaling all the weights changes none of those signs. Units die through big updates and biases, not through the initial scale.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "On a 10-class task the loss starts at 2.31 and stays there, even when you train on only ten examples with regularisation switched off. What is the likeliest explanation?",
      options: [
        {
          md: "A defect somewhere in the model, the loss function or the data pipeline",
          correct: true,
          why: "Beginning at 2.31, near $\\ln 10$, is correct, but any network with some capacity can memorise ten examples. If this one cannot, then either the gradients do not reach the weights, the labels are incorrect, or the loss is hooked up wrongly.",
        },
        {
          md: "Ten examples give the model too little to learn from",
          why: "Memorising ten examples involves no generalisation whatever, and that is why the test works. A shortage of data shows up as a held-out gap, never as a training loss frozen in place.",
        },
        {
          md: "The learning rate is too large for a batch this small",
          why: "An oversized step makes the loss bounce about or grow; it would not usually hold it at exactly $\\ln 10$. A loss stuck right at chance level on ten examples most often points to a wiring or data fault, so that no learning signal arrives at all.",
        },
        {
          md: "It needs dropout before it can begin",
          why: "Dropout works against memorising, so the test leaves it off deliberately.",
        },
      ],
    },
    {
      id: "q3",
      prompt: "Along which axis does layer norm compute its statistics, as opposed to batch norm?",
      options: [
        {
          md: "One example at a time, over its own features",
          correct: true,
          why: "Its output never depends on the other items in the batch, which suits sequence models with padded inputs and also inference on a single item.",
        },
        {
          md: "One feature at a time, over the examples of the batch",
          why: "That describes batch norm, which layer norm was invented to stand in for on sequence models.",
        },
        {
          md: "The weight matrices of each layer, instead of its activations",
          why: "That describes weight normalisation, which is a different technique. Layer norm is applied to activations.",
        },
        {
          md: "All features of all examples in the batch together",
          why: "That would use one mean and one spread for the whole batch, which standardises neither each feature (batch norm) nor each example (layer norm), and still depends on what else is in the batch.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`A ReLU layer takes $n = 1024$ inputs. What weight standard deviation does He initialisation prescribe? Answer to 4 decimal places.`,
      answer: { type: "number", value: 0.0441942, tol: 0, abs: 0.00006 },
      hint: String.raw`The variance is $2/n$; take its square root.`,
      solution: String.raw`$\sigma = \sqrt{2/n} = \sqrt{2/1024} = \sqrt{0.001953} = 0.0442$. For comparison, GPT-2 uses a constant 0.02, which equals $1/\sqrt{2500}$ and so is close to $1/\sqrt d$ for widths of 768 to 1600, and it also divides residual-branch outputs by $\sqrt{N}$, where $N$ is the number of residual layers.`,
    },
    {
      id: "e2",
      prompt: String.raw`Consider a 64-wide tanh network whose weights have standard deviation 0.01, given inputs of variance 1. Regard tanh as the identity (its arguments are tiny here). By what factor is the activations' standard deviation multiplied over 20 layers? Answer with 2 significant figures, typed like 1.2e-22.`,
      answer: { type: "number", value: 1.1529215e-22, tol: 0.043, unit: "×" },
      hint: String.raw`One layer multiplies the standard deviation by $\sigma\sqrt{n}$.`,
      solution: String.raw`Each layer applies $\sigma\sqrt n = 0.01 \times \sqrt{64} = 0.08$. Twenty layers give $0.08^{20} = 1.15 \times 10^{-22}$. The figure, set to $N(0, 0.01^2)$ with tanh, shows a number of that order at layer 20, differing slightly because it draws a finite sample of 128 inputs.`,
    },
    {
      id: "e3",
      prompt: String.raw`Under AdamW with learning rate $3\times10^{-4}$ and decay $\lambda = 0.1$, each weight is multiplied by $(1 - \eta\lambda)$ at every step, on top of the gradient update. Suppose one weight never receives any gradient. What fraction of its starting value survives 10,000 steps? Answer to 3 decimal places.`,
      answer: { type: "number", value: 0.7408149, tol: 0, abs: 0.0006 },
      hint: String.raw`Evaluate $(1 - \eta\lambda)^{10000}$, using $(1-x)^N \approx e^{-Nx}$ when $x$ is small.`,
      solution: String.raw`$\eta\lambda = 3\times10^{-5}$, and $(1 - 3\times10^{-5})^{10000} = 0.7408 \approx e^{-0.3}$. Around a quarter of an unused weight disappears in ten thousand steps. That is by design: only weights that the data keeps pushing on stay large.`,
    },
    {
      id: "e4",
      prompt: String.raw`A model with a 151,936-token vocabulary begins training from a small random initialisation. About what cross-entropy, in nats, should the very first step report? Answer to 2 decimal places.`,
      answer: { type: "number", value: 11.9312147, tol: 0, abs: 0.006, unit: "nats" },
      hint: String.raw`Predicting almost uniformly over $K$ outcomes gives cross-entropy $\ln K$.`,
      solution: String.raw`$\ln 151{,}936 = 11.93$ nats. Had the first logged loss been, say, 40, the output logits would be far too big at initialisation, and the output scale would need fixing before anything else.`,
    },
  ],
  readings: [
    {
      title: "Understanding the difficulty of training deep feedforward neural networks",
      authors: "Glorot, Bengio",
      year: 2010,
      url: "https://proceedings.mlr.press/v9/glorot10a.html",
      why: "The variance argument, layer-by-layer activation histograms, and the initialisation named after the first author.",
    },
    {
      title: "Delving deep into rectifiers",
      authors: "He, Zhang, Ren, Sun",
      year: 2015,
      url: "https://arxiv.org/abs/1502.01852",
      why: "Where the factor of two for ReLU comes from, worked out for the forward and backward passes.",
    },
    {
      title: "Batch normalization",
      authors: "Ioffe, Szegedy",
      year: 2015,
      url: "https://arxiv.org/abs/1502.03167",
      why: "The first normalisation layer; section 3 explains training-time versus inference-time statistics.",
    },
    {
      title: "Root mean square layer normalization",
      authors: "Zhang, Sennrich",
      year: 2019,
      url: "https://arxiv.org/abs/1910.07467",
      why: "Layer norm without the mean: why re-centring turns out to be unnecessary.",
    },
    {
      title: "Decoupled weight decay regularization",
      authors: "Loshchilov, Hutter",
      year: 2019,
      url: "https://arxiv.org/abs/1711.05101",
      why: "How L2 and weight decay come apart under Adam, and the single-line fix.",
    },
  ],
  tryIt: {
    text: "Runs on the Fine-tune page record a loss curve, and the compare view overlays several of them, so the patterns above can be looked for in a real run.",
    href: "/finetune",
    label: "Open Fine-tune",
  },
  source: { smileyId: "a8", files: ["tutorlessons-x.js"], mode: "adapted" },
};

export default lesson;
