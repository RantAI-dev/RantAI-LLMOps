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
      "The smallest computing unit of a network: a weighted sum of its inputs plus a bias, passed through an activation function.",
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
};
