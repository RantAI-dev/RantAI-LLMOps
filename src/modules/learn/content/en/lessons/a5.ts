import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley a5; files: tutorlessons4.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) so far the course minimised a squared error, which suits a two-colour playground; language models minimise something else,
 *     and it is worth deriving once because the result is so clean
 *  2) figure a5-softmax (scores, exponentials, probabilities, loss, gradient p - y)
 *  3) heading: where each step comes from: scores need turning into something positive that sums to one; exponentiating and
 *     normalising turns differences of scores into ratios of probabilities, which suits a model trained by adding and
 *     subtracting evidence
 *  4) probability of a whole text = product of token probabilities, so log-probability = sum; maximising likelihood = minimising
 *     the negative sum of log p; that is cross-entropy, the loss of every language model of the course
 *  5) note: the gradient is p - y: differentiating -log softmax(z)_y w.r.t. z, nearly everything cancels, leaving the predicted
 *     distribution with 1 subtracted at the true token; nothing else in a transformer is so tidy; the last layer needs no special
 *     treatment
 *  6) heading: reading the number; figure a5-surprise; a loss of 2.3 = as unsure as choosing among ten equally likely options;
 *     perplexity = exp(mean loss) becomes a quantity one can reason about
 *  7) warning: losses across different tokenizers are not comparable (more, shorter pieces make each piece easier, lowering the loss
 *     without predicting the text any better); compare perplexity only on identical text with identical tokenisation
 * Facts: 151,936 is the vocabulary (embedding) size in the Qwen2.5/Qwen3 configurations (config.json vocab_size); unverified offline.
 * Smiley product references: the "Quality tab" caveat is dropped.
 */
const lesson: Lesson = {
  id: "a5",
  track: "a",
  title: "Probability, likelihood and the loss",
  blurb:
    "The number that training minimises, derived instead of announced, together with the gradient it yields, about the simplest formula in the whole subject.",
  keywords: ["softmax", "cross entropy", "negative log likelihood", "loss", "gradient", "nats", "perplexity", "logits"],
  terms: ["logit", "perplexity"],
  prereq: ["a4"],
  goals: [
    "Convert a set of scores into probabilities using a softmax, by hand.",
    "Work out the cross-entropy loss in nats once the correct token is known.",
    "Derive the gradient $p - y$ at the scores and use it.",
    "Move between a loss value, a probability and a perplexity.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Up to now the course has minimised a squared error, which is what a playground with two colours of dots asks for. Language models minimise something different. It is worth deriving once, because what comes out is remarkably tidy.`,
    },
    { kind: "figure", id: "a5-softmax" },
    { kind: "h", id: "where-each-step-comes-from", text: "Where each step comes from" },
    {
      kind: "p",
      md: String.raw`A model produces one score, a [[logit|logit]], per token. To make probabilities from them you need numbers that are positive and add up to one. Exponentiating and then normalising does that, and it has a useful side effect: *differences* between scores become *ratios* between probabilities, which is just what a model trained by piling up and subtracting evidence wants.`,
    },
    {
      kind: "p",
      md: String.raw`Next, because the probability of a whole text is the product of its tokens' probabilities, its log-probability is a **sum** over the tokens. Maximising likelihood is therefore the same as minimising $-\sum \log p$. That quantity is cross-entropy, which is what each language model here is trained to minimise.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "The gradient is p − y",
      md: String.raw`Differentiate $-\log \mathrm{softmax}(z)_y$ with respect to the scores $z$ and nearly everything cancels. What is left is the predicted distribution with 1 taken off at the true token. No other piece of a transformer is so neat, and it means the backward pass starts from a simple, bounded signal: every component lies between −1 and 1.`,
    },
    { kind: "h", id: "reading-the-number", text: "Reading the number" },
    { kind: "figure", id: "a5-surprise" },
    {
      kind: "p",
      md: String.raw`A loss of 2.3 says the model was as unsure as someone picking among ten equally likely options. That is the one reading of the number worth carrying around, and it is what turns [[perplexity|perplexity]], the exponential of the average loss, into a quantity you can reason about instead of a bare score.`,
    },
    {
      kind: "callout",
      tone: "warn",
      title: "Losses from different tokenizers do not compare",
      md: String.raw`A model whose vocabulary slices text into more, shorter pieces has an easier task per piece and so a lower loss, without predicting the text any better. Perplexities are comparable only on identical text that has gone through identical tokenisation.`,
    },
  ],
  takeaways: [
    "Softmax exponentiates and normalises, which turns differences of scores into ratios of probabilities.",
    "Maximum likelihood is the same as minimising $-\\sum \\log p$, which is cross-entropy, the loss that the language models discussed later in this course are trained with.",
    "At the scores, the gradient equals $p - y$, i.e. what was predicted less what was wanted.",
    "A loss of $L$ nats corresponds to the uncertainty of a uniform choice between $e^L$ options, and $e^L$ is the perplexity.",
    "Losses measured with different tokenizers cannot be compared directly.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "Why does differentiating the cross-entropy loss by the scores leave just $p - y$?",
      options: [
        {
          md: "Almost everything cancels between the softmax's derivative and the log's",
          correct: true,
          why: "Writing out $\\partial(-\\log \\mathrm{softmax}(z)_y)/\\partial z_k$ gives $p_k - \\delta_{ky}$ at once. This is a large part of why classifiers pair a softmax with cross-entropy: the combination has about the simplest derivative you could ask for.",
        },
        {
          md: "The loss is a linear function of the scores",
          why: "Far from it: the scores pass through an exponential, a normalisation and a log, a very non-linear chain. The neat result comes from terms cancelling, not from linearity.",
        },
        {
          md: "The target $y$ is one-hot",
          why: "That makes the formula convenient to write, yet a soft target, as in distillation, gives the identical prediction-minus-target form.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "Every score fed into a softmax is raised by 5. How do the output probabilities change?",
      options: [
        {
          md: "Nothing: every probability stays the same",
          correct: true,
          why: "Each exponential is multiplied by $e^5$ in both the numerator and the sum, so the factor cancels. Only differences between scores matter, which is also why software subtracts the maximum score first, to avoid overflow.",
        },
        {
          md: "All of them rise by the same factor",
          why: "They have to keep adding up to one, so they cannot all rise. In fact none of them moves at all.",
        },
        {
          md: "The top token gains most, just as when the temperature is lowered",
          why: "Dividing by a temperature below 1 does that. Adding a constant leaves every ratio untouched.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Three tokens receive the scores $z = (2, 1, 0)$, and the correct one is the second token, the one with score 1. Find the cross-entropy loss in nats, to 3 decimal places.`,
      answer: { type: "number", value: 1.40761, tol: 0, abs: 0.0006, unit: "nats" },
      hint: String.raw`The probability of the second token is $p_2 = e^{1}/(e^{2} + e^{1} + e^{0})$, and the loss is $-\ln p_2$.`,
      solution: String.raw`The exponentials are $e^2 = 7.389$, $e^1 = 2.718$ and $e^0 = 1$, which sum to $11.107$. So $p = (0.665, 0.245, 0.090)$ and the loss is $-\ln 0.2447 \approx 1.408$ nats.`,
    },
    {
      id: "e2",
      prompt: String.raw`For the same scores and the same target, find $\partial L / \partial z_2$, the sensitivity of the loss to the correct token's score, to 3 decimal places.`,
      answer: { type: "number", value: -0.75527, tol: 0, abs: 0.0006 },
      hint: "Use $p - y$: take 1 away at the true token.",
      solution: String.raw`$p_2 - 1 = 0.2447 - 1 = -0.7553$. The sign is negative, so gradient descent will raise $z_2$. The other two components are $+0.665$ and $+0.090$, and the three of them add up to zero.`,
    },
    {
      id: "e3",
      prompt: String.raw`An untrained model spreads its probability evenly over a vocabulary of 151,936 tokens. Find its loss per token, in nats, to 2 decimal places.`,
      answer: { type: "number", value: 11.9312, tol: 0, abs: 0.006, unit: "nats" },
      hint: "A uniform guess gives the true token $p = 1/151936$.",
      solution: String.raw`$-\ln(1/151936) = \ln 151936 \approx 11.93$ nats, a perplexity equal to the vocabulary size, 151,936. The first loss logged by a real run should sit near this figure, and one far above it points to something broken.`,
    },
  ],
  readings: [
    {
      title: "A mathematical theory of communication",
      authors: "Shannon",
      year: 1948,
      url: "https://doi.org/10.1002/j.1538-7305.1948.tb01338.x",
      why: "The source of entropy and cross-entropy, and of the habit of measuring surprise in logarithms.",
    },
    {
      title: "Probabilistic interpretation of feedforward classification network outputs",
      authors: "Bridle",
      year: 1990,
      url: "https://doi.org/10.1007/978-3-642-76153-9_28",
      why: "Introduced the name softmax and used it together with a loss based on likelihood.",
    },
    {
      title: "A neural probabilistic language model",
      authors: "Bengio, Ducharme, Vincent, Jauvin",
      year: 2003,
      url: "https://www.jmlr.org/papers/v3/bengio03a.html",
      why: "Predicting the next word with a vocabulary-wide softmax trained on cross-entropy: the objective of this course in its earliest neural version.",
    },
  ],
  source: { smileyId: "a5", files: ["tutorlessons4.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
