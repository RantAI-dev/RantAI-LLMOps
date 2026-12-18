/** Glossary terms used by the lessons (`[[key|text]]` in the Markdown). Definitions are written for this course. */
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
};
