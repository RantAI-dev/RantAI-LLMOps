import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley b3; files: tutorlessons.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) training has one objective, nothing about "understanding": predict the next token; at each position put a probability on
 *     each of tens of thousands of tokens; scored by the probability given to the one that really came next
 *  2) heading, the simplest thing that works: count what followed each short context in a big corpus and answer with the proportions
 *  3) figure b3-ngram; longer context makes the table sharper and sparser; with a 50,000-word vocabulary there are more possible
 *     three-word contexts than atoms in the corpus, so most test contexts were never seen; that is the wall counting hits and that
 *     learning walks around: a neural model needs contexts whose vectors point in similar directions, not this exact one
 *  4) heading, how a score is reported: log-probability (0 certain, -0.69 one in two, -2.3 one in ten; averages of log-probs behave,
 *     averages of probabilities do not); perplexity = exp(minus mean log-probability), 10 = as unsure as ten equal options
 *  5) note: perplexity is comparable only on identical text measured the same way
 *  6) a model is a function from token ids to a probability for every next id; the next track is about the arrangement of matrices
 *     that does it astonishingly well
 * exercises (meta): P(cat|the) = 3/8 = 0.375; perplexity of log-probs -0.5, -2.0, -1.2, -0.3 = e; 50,000^3 = 1.25e14
 * Our own corpus and counts (lib/corpus.ts, lib/ngram.ts); the lesson quotes only what src/modules/learn/ngram.test.ts asserts.
 * Smiley product references (llama.cpp's perplexity method, the Explore lab) are dropped.
 */
const lesson: Lesson = {
  id: "b3",
  track: "b",
  title: "Predicting the next token",
  blurb: "The single goal a language model is trained for: look at all the text so far and assign a probability to each candidate for the next token.",
  keywords: ["language model", "next token", "n-gram", "perplexity", "cross entropy", "log probability", "sparsity"],
  terms: ["perplexity"],
  prereq: ["a5", "b1"],
  goals: [
    "Derive the chance of the next token from n-gram counts.",
    "Turn a list of per-token log-probabilities into a perplexity.",
    "Use a simple count to show why long n-gram contexts grow too sparse to help.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`No part of training is labelled understanding. The only job is to **predict the next token**. The model reads a text, and at every position it divides probability among every one of the many thousands of possible followers. Its score is the probability it had put on the token that really came next.`,
    },
    { kind: "h", id: "the-simplest-thing-that-works", text: "The simplest thing that works" },
    {
      kind: "p",
      md: String.raw`Plain counting can do it. Sweep through a big pile of text, record what came after each short stretch, and when that stretch recurs, reply with the proportions you recorded.`,
    },
    { kind: "figure", id: "b3-ngram" },
    {
      kind: "p",
      md: String.raw`Lengthen the window from a single word to three and the predictions get sharper while the table gets emptier. Fifty thousand words allow far more three-word combinations than any corpus contains words, so most combinations met later on were never counted, and the table has no entry to give. Counting hits that wall and learning gets past it: a neural model need not have seen *this exact* context, because contexts with vectors pointing in similar directions behave alike.`,
    },
    { kind: "h", id: "how-a-score-is-reported", text: "How a score is reported" },
    {
      kind: "p",
      md: String.raw`Two quantities turn up everywhere:

- **Log-probability** means taking the natural logarithm of whatever probability the model assigned. Zero stands for certainty, $-0.69$ for even odds and $-2.3$ for one chance in ten. Averaging log-probabilities is well behaved, while averaging raw probabilities is not.
- **[[perplexity|Perplexity]]** is $\exp$ of the negated mean log-probability. A perplexity of 10 says that, on typical tokens, the model hesitated as though picking among ten options that were all equally likely.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "Compare perplexity only like with like",
      md: String.raw`Perplexities can be set side by side only when they come from the same text, the same tokenizer and the same measuring procedure. Cut the text differently and the model faces a different prediction task, so the figures stop meaning the same thing.`,
    },
    {
      kind: "p",
      md: String.raw`Seen from outside, then, a language model maps a run of token ids to a probability for each candidate id that might come next. The next track opens up the specific design of matrices that turned out to be remarkably good at it.`,
    },
  ],
  takeaways: [
    "Training has one goal: assign probability to the next token, judged by the share the real token received.",
    "Counting n-grams is fine until the context lengthens, after which a growing share of new contexts is unseen.",
    "A neural model generalises since related contexts receive related vectors, even if this very context never occurred.",
    "Log-probabilities average well, and perplexity, $\\exp$ of their negated mean, reads as an effective number of choices.",
    "Perplexity is a fair comparison only for the same text and the same tokenizer.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "Fresh text gets a worse perplexity from a counting model with three words of context than from one with two, despite the longer context being more specific. Why?",
      options: [
        {
          md: "A large share of its three-word contexts never occurred in training",
          correct: true,
          why: "Sparsity. As the context lengthens, a bigger share of contexts is new, and a context never seen tells the table nothing. That is the barrier that pushed the field towards learned representations.",
        },
        {
          md: "Longer contexts say less about the word that follows",
          why: "They say more whenever they are available. The trouble is how rarely that happens.",
        },
        {
          md: "It has extra parameters and overfits",
          why: "Nothing is fitted here, only a table of counts is kept. The failure is one of coverage and not overfitting in the usual sense.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "On some text a model reaches a perplexity of exactly 1. What does that tell you?",
      options: [
        {
          md: "It put probability 1 on every real next token",
          correct: true,
          why: "Perplexity 1 requires a mean log-probability of 0. Since no log-probability is positive, every one was 0, meaning full certainty and no misses. On text kept out of training, that nearly always signals the text leaked into the training data.",
        },
        {
          md: "It hesitated like someone picking from two choices",
          why: "That would be perplexity 2. Perplexity 1 is a choice with a single option and no doubt.",
        },
        {
          md: "It missed on every token",
          why: "Misses produce large negative log-probabilities, which drive perplexity up and not down to 1.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Across a corpus, *the* is followed by another word on 8 occasions: *mat* four times, *cat* three times and *dog* once. What does a bigram model estimate for $P(\text{cat} \mid \text{the})$?`,
      answer: { type: "number", value: 0.375, tol: 0, abs: 0.0005 },
      hint: String.raw`Divide the count of *the cat* by the count of *the* with anything after it.`,
      solution: String.raw`$3/8 = 0.375$. The same method gives $P(\text{bird} \mid \text{the}) = 0$, since the table is silent on a follow-up it has not met, a hole that smoothing tries to fill.`,
    },
    {
      id: "e2",
      prompt: String.raw`Four tokens receive the log-probabilities $-0.5$, $-2.0$, $-1.2$ and $-0.3$. Give the perplexity over these four, to 3 decimal places.`,
      answer: { type: "number", value: 2.71828, tol: 0, abs: 0.0006 },
      hint: String.raw`Perplexity is $\exp(-\text{mean log-probability})$.`,
      solution: String.raw`The mean is $(-0.5 - 2.0 - 1.2 - 0.3)/4 = -1.0$, so the perplexity is $e^{1} \approx 2.718$, about the doubt of a pick among 2.7 tokens that are all equally probable.`,
    },
    {
      id: "e3",
      prompt: String.raw`A vocabulary has 50,000 words. How many distinct three-word contexts exist? Write it in the form 1.25e14.`,
      answer: { type: "number", value: 1.25e14, tol: 0.01, unit: "contexts" },
      hint: "Every one of the three slots can be filled by any of the 50,000 words.",
      solution: String.raw`$50{,}000^3 = 1.25 \times 10^{14}$. No corpus gets near covering that many, so most three-word contexts that appear later were never tallied, the barrier the text describes.`,
    },
  ],
  readings: [
    {
      title: "Prediction and entropy of printed English",
      authors: "Shannon",
      year: 1951,
      url: "https://doi.org/10.1002/j.1538-7305.1951.tb01366.x",
      why: "Predicting the next letter as a way to measure what a reader knows: this lesson's objective, seventy years early.",
    },
    {
      title: "Speech and Language Processing (3rd ed. draft), chapter 3: N-gram language models",
      authors: "Jurafsky, Martin",
      year: 2026,
      url: "https://web.stanford.edu/~jurafsky/slp3/3.pdf",
      why: "Counting, smoothing and perplexity, worked through step by step.",
    },
    {
      title: "A neural probabilistic language model",
      authors: "Bengio, Ducharme, Vincent, Jauvin",
      year: 2003,
      url: "https://www.jmlr.org/papers/v3/bengio03a.html",
      why: "An answer to the sparsity barrier: attach vectors to words so an unseen context can look like one already seen.",
    },
  ],
  source: { smileyId: "b3", files: ["tutorlessons.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
