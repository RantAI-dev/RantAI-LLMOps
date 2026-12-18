/** Glossary terms used by the lessons (`[[key|text]]` in the Markdown). Tracks A to C: definitions written for this course; tracks D to W: as in the course they come from. */
export type GlossaryEntry = { term: string; short: string };

export const GLOSSARY: Record<string, GlossaryEntry> = {
  tensor: {
    term: "Tensor",
    short:
      "A block of numbers arranged along one or more axes: a vector has one, a matrix has two, and higher-dimensional blocks follow the same idea. Nearly everything a model stores or computes is a tensor.",
  },
  parameter: {
    term: "Parameter",
    short:
      "One of the numbers inside a model that training adjusts: every entry of every weight matrix and every bias counts. A model's size is quoted as its parameter count.",
  },
  neuron: {
    term: "Neuron",
    short:
      "The smallest computing unit of a network: a weighted sum of its inputs plus a bias, passed through an activation function. Transformers often leave the bias out.",
  },
  activation: {
    term: "Activation function",
    short:
      "The bending function applied to a neuron's weighted sum, such as sigmoid, tanh or ReLU. It is what stops stacked layers from collapsing into a single matrix.",
  },
  gradient: {
    term: "Gradient",
    short:
      "For every weight, how fast the loss changes when that weight is nudged up, and in which direction. Training steps each weight the opposite way.",
  },
  logit: {
    term: "Logit",
    short:
      "A model's raw score for one candidate, before it is turned into a probability. Logits can be any size and any sign; a softmax turns a list of them into probabilities.",
  },
  perplexity: {
    term: "Perplexity",
    short:
      "The exponential of the average loss in nats. It reads as the number of equally likely options the model was effectively choosing between at each step.",
  },
  normalisation: {
    term: "Normalisation layer",
    short:
      "A layer that rescales its input to a standard size at every step, so that signals and gradients keep a steady scale through a deep network. Layer norm and RMSNorm do this per example.",
  },
  "weight-decay": {
    term: "Weight decay",
    short:
      "A small shrinkage applied to every weight at each step, which keeps weights from growing large and curbs over-fitting. AdamW applies it directly to the weights.",
  },
  dropout: {
    term: "Dropout",
    short:
      "During training, setting each activation to zero at random with some probability and scaling up the survivors, so that no single unit can be relied on.",
  },
  "gradient-clipping": {
    term: "Gradient clipping",
    short:
      "Rescaling the whole gradient whenever its length exceeds a chosen limit, so that one unusually large batch cannot throw the weights far off course.",
  },
  token: {
    term: "Token",
    short:
      "One piece of text as a model sees it: a word, part of a word or a single character, looked up in a fixed vocabulary and handled as an integer. A tokenizer is the program that does the cutting.",
  },
  vocabulary: {
    term: "Vocabulary",
    short:
      "The fixed list of tokens a model can read and write. Its size is set before training and every token has a position in it, which is its id.",
  },
  embedding: {
    term: "Embedding",
    short:
      "A learned vector standing for a token. A table with one row per vocabulary entry turns each token id into such a vector, and training arranges the rows so that related tokens are close.",
  },
  "context-window": {
    term: "Context window",
    short:
      "The number of token positions a model can read in one call. Whatever does not fit is left out, and the model is not told that anything is missing.",
  },
  "kv-cache": {
    term: "Key-value cache",
    short:
      "The keys and values a model has already computed for the earlier tokens, kept so that each new token does not recompute them. It grows in a straight line with the length of the text and can rival the weights in size.",
  },
  rnn: {
    term: "Recurrent network (RNN)",
    short:
      "A network that reads a sequence one step at a time and carries a hidden state from each step to the next, using the same weights at every step.",
  },
  bptt: {
    term: "Back-propagation through time",
    short:
      "Training a recurrent network by unrolling it into one layer per step and back-propagating through the whole chain, so that the gradient is a product of one factor per step.",
  },
  "vanishing-gradient": {
    term: "Vanishing gradient",
    short:
      "A gradient that shrinks towards zero as it is carried back through many steps or layers, so that early parts of the network learn almost nothing. Its mirror image, a gradient that grows without limit, is called exploding.",
  },
  lstm: {
    term: "LSTM",
    short:
      "A recurrent network with a second, cell state that is updated by addition and controlled by gates. When the forget gate stays near one, gradient can flow back along the cell over many steps.",
  },
  attention: {
    term: "Attention",
    short:
      "The operation that lets each position in a text read from earlier positions. It scores how well each earlier position fits what the current one is looking for, and returns a blend of what those positions hold, with the best fits weighing most.",
  },
  query: {
    term: "Query",
    short:
      "A vector a position produces to say what it is looking for. It is compared by dot product with the key of every position it may read, and a high score means a good match.",
  },
  key: {
    term: "Key",
    short:
      "A vector a position produces to advertise itself to the queries of other positions. It is only used to compute scores; what a position passes on is its value.",
  },
  value: {
    term: "Value",
    short:
      "The vector a position hands over when it is read. An attention output is the average of the values of the positions read, each weighted by its attention weight.",
  },
  "causal-mask": {
    term: "Causal mask",
    short:
      "The rule that a position may read only itself and earlier positions. It is applied by setting the scores of later positions to minus infinity before the softmax, so they get exactly zero weight and a model can be trained on the next word without seeing it.",
  },
  head: {
    term: "Attention head",
    short:
      "One of several attentions that run side by side in a layer, each with its own query, key and value matrices on a slice of the vector. Their results are joined and mixed, and different heads tend to learn different jobs.",
  },
  rope: {
    term: "RoPE (rotary position embedding)",
    short:
      "A way of telling attention where each word sits: the numbers of every query and key are taken in pairs and each pair is turned by an angle that grows with position. After the dot product only the gap between two positions is left.",
  },
  "residual-stream": {
    term: "Residual stream",
    short:
      "The vector kept at each position as it passes through a transformer. It starts as the word's embedding, and every attention layer and every MLP adds its output to it without replacing what is already there.",
  },
  rmsnorm: {
    term: "RMSNorm",
    short:
      "A normalisation that divides a vector by its root mean square and then multiplies each entry by a learned gain. It resets the scale and keeps the direction, and is layer norm without the mean subtraction.",
  },
  mlp: {
    term: "MLP (feed-forward network)",
    short:
      "The part of a transformer block that works on each position on its own: the vector goes through a small network with one wide hidden layer and the result is added back to the residual stream. It is where most of a block's weights sit.",
  },
  swiglu: {
    term: "SwiGLU",
    short:
      "A gated form of the MLP with three matrices. One matrix, passed through the silu function, scales the output of a second element by element, and a third matrix writes the product back to the residual stream.",
  },
  temperature: {
    term: "Temperature",
    short:
      "A number that divides the model's scores before the softmax when a word is chosen. Below 1 it makes the likeliest words even more likely, above 1 it flattens the odds, and at 0 the largest score always wins.",
  },
  "top-k": {
    term: "Top-k",
    short:
      "A cut applied before drawing a word: keep only the k most probable words, drop the rest, and renormalise what is left so that it adds up to 1 again.",
  },
  "top-p": {
    term: "Top-p (nucleus sampling)",
    short:
      "A cut applied before drawing a word: keep the smallest group of most probable words whose probabilities add up to at least p, then renormalise. The group is small when the model is sure and large when it is not.",
  },
  gqa: {
    term: "Grouped-query attention (GQA)",
    short:
      "A form of attention in which several query heads share one key head and one value head. The number of stored keys and values, and so the cache, shrinks by the size of the group while the quality stays close to full multi-head attention.",
  },
  "induction-head": {
    term: "Induction head",
    short:
      "An attention head that, at the current word, looks for an earlier place where the same word occurred and attends to the word that followed it, which lets a model continue a pattern it has seen earlier in the same text.",
  },

  // Tracks D to W: definitions as in the course these lessons come from (short text verbatim).
  "ablation-head": {
    term: "Head ablation",
    short:
      "Switch one attention head off and measure what the answer loses.",
  },
  "act-patching": {
    term: "Activation patching",
    short:
      "Copy one activation from a clean run into a corrupted run and measure how much of the answer comes back.",
  },
  advantage: {
    term: "Advantage A(s,a)",
    short:
      "How much better an action is than the policy's average in that state: Q(s,a) − V(s).",
  },
  "agent-loop": {
    term: "Agent loop",
    short:
      "A model called repeatedly: it asks for a tool, the result is appended, it is called again, until it answers.",
  },
  allreduce: {
    term: "All-reduce",
    short:
      "Every GPU ends up with the sum of every GPU's tensor.",
  },
  bandit: {
    term: "Multi-armed bandit",
    short:
      "An MDP with one state: pick an arm, get a random reward, learn which arm is best while paying for the lessons.",
  },
  "baseline-rl": {
    term: "Baseline",
    short:
      "A number subtracted from the return in a policy gradient. Unbiased if it does not depend on the action; it cuts variance.",
  },
  "behaviour-cloning": {
    term: "Behaviour cloning",
    short:
      "Supervised learning on an expert's (state, action) pairs. Fast, and fragile off the expert's path.",
  },
  bellman: {
    term: "Bellman equation",
    short:
      "Value now = expected reward now + γ × value of where you land. The recursion every RL method uses.",
  },
  bf16: {
    term: "bfloat16",
    short:
      "A 16-bit float with fp32's 8-bit exponent and only 7 mantissa bits.",
  },
  bm25: {
    term: "BM25",
    short:
      "The standard lexical ranking function: term overlap, weighted by rarity, saturated and length-normalised.",
  },
  bootstrap: {
    term: "Bootstrap interval",
    short:
      "A range the true effect plausibly lies in, from resampling the test items.",
  },
  bpw: {
    term: "Bits per weight",
    short:
      "The file's average storage cost per parameter. 16 is unquantised; 4–5 is typical.",
  },
  "bradley-terry": {
    term: "Bradley–Terry / Elo",
    short:
      "A model of pairwise wins: P(i beats j) = s_i / (s_i + s_j) = σ(r_i − r_j) with s = e^r; Elo is the same thing in base 10.",
  },
  bubble: {
    term: "Pipeline bubble",
    short:
      "Time a pipeline stage spends idle, waiting for its neighbours.",
  },
  "budget-ledger": {
    term: "Budget ledger",
    short:
      "What an agent run may spend — builds, scores, checks, fits, tunes, rounds, wall clock, dollars — enforced per call.",
  },
  cfg: {
    term: "Classifier-free guidance",
    short:
      "Steering a diffusion sample by extrapolating from the unconditional prediction.",
  },
  contamination: {
    term: "Contamination",
    short:
      "Test-set text that leaked into the training data.",
  },
  contrastive: {
    term: "Contrastive learning",
    short:
      "Learning by telling matched pairs from mismatched ones.",
  },
  convolution: {
    term: "Convolution",
    short:
      "A small grid of weights slid across an image, the same weights at every position.",
  },
  cot: {
    term: "Chain of thought",
    short:
      "Asking a model to write its intermediate steps before the answer.",
  },
  dagger: {
    term: "DAgger",
    short:
      "Run the learner, ask the expert what it should have done in the states it actually reached, retrain on everything.",
  },
  dedup: {
    term: "Deduplication",
    short:
      "Removing exact and near-duplicate documents from a training corpus.",
  },
  "dense-retrieval": {
    term: "Dense retrieval",
    short:
      "Ranking passages by the cosine similarity of learned vectors for the query and each passage.",
  },
  diffusion: {
    term: "Diffusion model",
    short:
      "A generator trained to undo a gradual addition of noise.",
  },
  discount: {
    term: "Discount factor γ",
    short:
      "How much a reward one step later is worth, as a fraction of the same reward now.",
  },
  dla: {
    term: "Direct logit attribution",
    short:
      "Who wrote the next token: the logit split into what each layer's heads and neurons added.",
  },
  ffn: {
    term: "Feed-forward network (FFN / MLP)",
    short:
      "The half of each layer that is not attention: a wide bank of neurons.",
  },
  "first-choice": {
    term: "First-choice rate (top-1)",
    short:
      "How often the wanted token is the model's first choice — a statistic no rescaling of the logits can move.",
  },
  flops: {
    term: "FLOPs",
    short:
      "Floating-point operations: one multiply or one add. A multiply-add is two.",
  },
  fusion: {
    term: "Kernel fusion",
    short:
      "Doing several operations in one GPU kernel so intermediates never touch main memory.",
  },
  "gain-obj": {
    term: "Gain",
    short:
      "The paired change in log-probability of the right answer, nats per answer token, candidate less base. The base scores exactly 0.",
  },
  gate: {
    term: "The gate · verdict",
    short:
      "The referee: did the edit help, hurt, or do nothing you could tell from chance?",
  },
  gguf: {
    term: "GGUF",
    short:
      "The file format a local model ships in.",
  },
  "grid-edit": {
    term: "Grid-preserving edit",
    short:
      "Write an edit back into a quantised block by re-rounding only the weights it changed, on the block's existing scales.",
  },
  hbm: {
    term: "HBM (high-bandwidth memory)",
    short:
      "A GPU's main memory: tens of gigabytes, a few terabytes a second.",
  },
  heldout: {
    term: "Held-out half",
    short:
      "Test items the edit was never tuned on.",
  },
  holm: {
    term: "Holm correction",
    short:
      "Fair p-values when you tried several strengths.",
  },
  icl: {
    term: "In-context learning",
    short:
      "A model doing a new task from examples placed in its prompt, with no change to its weights.",
  },
  infonce: {
    term: "InfoNCE",
    short:
      "Cross-entropy over a batch where the right answer is the true pair.",
  },
  "instruction-hierarchy": {
    term: "Instruction hierarchy",
    short:
      "Training a model to rank instructions by source: system above user above tool output and retrieved data.",
  },
  intensity: {
    term: "Arithmetic intensity",
    short:
      "FLOPs done per byte moved from memory.",
  },
  isoflop: {
    term: "IsoFLOP curve",
    short:
      "Loss against model size for runs that all cost the same compute.",
  },
  kquant: {
    term: "K-quant",
    short:
      "llama.cpp's better 4–6 bit formats: finer scales chosen by a search.",
  },
  layer: {
    term: "Layer",
    short:
      "One repeat of the model's basic block: attention, then a feed-forward network.",
  },
  lens: {
    term: "Logit lens",
    short:
      "Reading what a neuron 'says' by pushing its write vector straight through the output head.",
  },
  "llm-judge": {
    term: "LLM-as-judge",
    short:
      "Using a language model to grade or compare other models' answers.",
  },
  "logit-diff": {
    term: "Logit difference",
    short:
      "The logit of the right answer minus the logit of the wrong one — a metric that is linear in what each component writes.",
  },
  logprob: {
    term: "Log-probability",
    short:
      "The natural log of a probability: 0 is certain, −0.69 is one in two, −2.3 is one in ten.",
  },
  lora: {
    term: "LoRA adapter",
    short:
      "A small add-on file that changes a model without rewriting it.",
  },
  lossscale: {
    term: "Loss scaling",
    short:
      "Multiplying the loss by a large constant so small fp16 gradients do not round to zero.",
  },
  mcts: {
    term: "Monte Carlo tree search (MCTS)",
    short:
      "Grow a search tree by repeated simulations: select by UCT, expand one node, roll out, back up the result.",
  },
  mdp: {
    term: "Markov decision process (MDP)",
    short:
      "States, actions, transition probabilities, rewards and a discount: the standard statement of a sequential decision problem.",
  },
  metadata: {
    term: "Metadata",
    short:
      "The settings stored in the file: architecture, sizes, tokenizer, chat template.",
  },
  mfu: {
    term: "MFU (model FLOPs utilisation)",
    short:
      "The share of the hardware's peak that goes into the model's own arithmetic.",
  },
  minhash: {
    term: "MinHash",
    short:
      "A short signature of a set whose agreement estimates the Jaccard similarity.",
  },
  "miss-coll": {
    term: "Miss and collateral loss",
    short:
      "The two ways an edit fails to land exactly: movement it asked for that did not happen, and movement nobody asked for.",
  },
  mmproj: {
    term: "mmproj file",
    short:
      "The GGUF that holds a VLM's vision encoder and projector.",
  },
  moe: {
    term: "Mixture of experts (MoE)",
    short:
      "A model whose feed-forward part is split into many 'experts', only a few of which run per token.",
  },
  null: {
    term: "Null (control)",
    short:
      "What you would see by chance. A finding only counts if it beats it.",
  },
  "offline-rl": {
    term: "Offline RL",
    short:
      "Learning a policy from a fixed log of past experience, with no further interaction.",
  },
  "paired-test": {
    term: "Paired difference, SE and z",
    short:
      "Score both models on the same items, subtract item by item, and divide the mean difference by its standard error.",
  },
  patch: {
    term: "Patch (.smpatch)",
    short:
      "Only the changed blocks of an edit, with checksums of before and after.",
  },
  "patch-embedding": {
    term: "Patch embedding",
    short:
      "The one matrix that turns a flattened P×P×3 patch into a token.",
  },
  pattern: {
    term: "Attention pattern",
    short:
      "A picture of where a head looks: for each token, how much weight it puts on each earlier token.",
  },
  "policy-gradient": {
    term: "Policy gradient (REINFORCE)",
    short:
      "Raise the log-probability of each action in proportion to the return that followed it.",
  },
  "policy-rl": {
    term: "Policy",
    short:
      "The agent's rule for choosing an action in each state, π(a|s).",
  },
  polysemantic: {
    term: "Polysemantic neuron",
    short:
      "A neuron that responds to several unrelated things.",
  },
  "prompt-injection": {
    term: "Prompt injection",
    short:
      "Text that the model reads as data but obeys as an instruction.",
  },
  qlearning: {
    term: "Q-learning",
    short:
      "Off-policy TD control: move Q(s,a) towards r + γ max_a′ Q(s′,a′).",
  },
  quantisation: {
    term: "Quantisation",
    short:
      "Storing each weight in fewer bits. Smaller and faster, at some cost in accuracy.",
  },
  rag: {
    term: "Retrieval-augmented generation (RAG)",
    short:
      "Fetch passages relevant to the question and put them in the prompt before the model answers.",
  },
  randomnull: {
    term: "Random-edit null",
    short:
      "The same amount of change, scrambled. A real edit must beat it.",
  },
  "recall-at-k": {
    term: "Recall@k",
    short:
      "The share of the relevant passages that appear among the top k retrieved.",
  },
  "receptive-field": {
    term: "Receptive field",
    short:
      "The patch of the input that one unit can see.",
  },
  regret: {
    term: "Regret",
    short:
      "Reward lost, in total, compared with always making the best choice.",
  },
  rlhf: {
    term: "RLHF",
    short:
      "Fit a reward model to human preferences, then maximise it with RL under a KL penalty to the starting model.",
  },
  router: {
    term: "Router",
    short:
      "The small matrix that picks which experts handle a token.",
  },
  sae: {
    term: "Sparse autoencoder (SAE)",
    short:
      "A wide, sparse dictionary trained on a model's activations, to recover features from superposition.",
  },
  scalinglaw: {
    term: "Scaling law",
    short:
      "A fitted power law predicting loss from parameters, data or compute.",
  },
  "score-function": {
    term: "Score",
    short:
      "The gradient of the log-density: the direction in which data becomes more likely.",
  },
  "self-consistency": {
    term: "Self-consistency",
    short:
      "Sample several reasoning chains and take the most common final answer.",
  },
  stats: {
    term: "Kurtosis · outliers · sparsity",
    short:
      "The shape of a tensor's values, which decides how well it survives quantisation.",
  },
  steer: {
    term: "Steering",
    short:
      "Nudging a model while it writes, by adding a direction to its internal state at one layer.",
  },
  superblock: {
    term: "Super-block (K-quant)",
    short:
      "256 weights stored together: one scale for the block, a small scale per sub-block, and the codes.",
  },
  superposition: {
    term: "Superposition",
    short:
      "More features than dimensions, stored as directions that are almost — not exactly — orthogonal.",
  },
  td: {
    term: "Temporal-difference (TD) learning",
    short:
      "Update a value towards one observed reward plus the current estimate of the next state's value.",
  },
  teacher: {
    term: "Teacher forcing",
    short:
      "Scoring a known answer instead of generating one: how likely does the model find each token of it?",
  },
  "temp-control": {
    term: "Temperature control",
    short:
      "One scalar on the final norm, fitted to the same items — the gain a decoding setting buys without changing anything the model knows.",
  },
  template: {
    term: "Chat template",
    short:
      "The recipe that turns a conversation into the exact text the model was trained on.",
  },
  "test-time": {
    term: "Test-time compute",
    short:
      "Spending more computation per question at inference: longer reasoning, more samples, search, verification.",
  },
  thompson: {
    term: "Thompson sampling",
    short:
      "Draw a plausible mean for each arm from its posterior, pull the arm whose draw is highest.",
  },
  "tool-call": {
    term: "Tool call (function calling)",
    short:
      "The model emits a structured request — a tool name and JSON arguments — that the host program executes.",
  },
  tracing: {
    term: "Causal tracing",
    short:
      "Break the input, restore one activation, see if the answer comes back.",
  },
  ucb: {
    term: "UCB1 (upper confidence bound)",
    short:
      "Pull the arm whose plausible best case is highest: mean + √(2 ln t / n).",
  },
  validate: {
    term: "Validation scorecard",
    short:
      "Every check worth running after a weight edit, in one verdict.",
  },
  "value-fn": {
    term: "Value function V, Q",
    short:
      "The expected discounted return from a state (V) or from a state and a first action (Q), following a policy.",
  },
  vit: {
    term: "Vision transformer (ViT)",
    short:
      "A transformer whose tokens are image patches.",
  },
  vlm: {
    term: "Vision-language model (VLM)",
    short:
      "A language model that also reads images, as tokens in its context.",
  },
  zero: {
    term: "ZeRO / FSDP",
    short:
      "Data parallelism that shards the optimiser state, gradients and weights across the data-parallel GPUs.",
  },
  zscore: {
    term: "z-score",
    short:
      "How many standard deviations away from 'nothing happened'. Above about 2 is unlikely to be chance.",
  },
};
