import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c9; files: tutorlessons2.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) the model outputs a score for every word; choosing one is a separate step that lives outside the weights (figure c9-sample)
 *  2) temperature divides the scores before the softmax: below 1 sharper, above 1 flatter, 0 is plain "take the maximum" (greedy)
 *  3) top-k keeps a fixed number of words; top-p keeps the shortest list whose probabilities reach p, so its size adapts to confidence
 *  4) warning: the order of the steps matters and engines differ (our order: temperature, top-k, top-p, renormalise, draw)
 *  5) figure c9-generate: the micro model producing text with seeded draws
 *  6) why sample at all: greedy is repeatable and good for exact tasks, but loops; sampling buys variety and a way out of loops
 * exercises (meta): temperature 0.5 on scores (2,1,0); how many tokens survive top-p 0.8; renormalised top probability after a cut
 * Our own examples: scores (3, 1, 0) at temperatures 1, 2 and 0.5; six probabilities 0.40 ... 0.04 with top-k 4 then top-p 0.7;
 * the pipeline order is read from lib/sampling.ts. Smiley product references (its settings, Sessions and Benchmarks views) are dropped.
 */
const lesson: Lesson = {
  id: "c9",
  track: "c",
  title: "Choosing a word: temperature, top-k, top-p",
  blurb: "The model hands back a probability for every word. Turning that list into one chosen word is a separate step with three dials.",
  keywords: ["sampling", "temperature", "top-k", "top-p", "nucleus", "greedy decoding", "decoding", "seed"],
  terms: ["temperature", "top-k", "top-p"],
  prereq: ["c8", "a5"],
  goals: [
    "Apply a temperature to a list of scores and compute the probabilities that result.",
    "Apply a top-k and a top-p cut, find which tokens are kept, and renormalise.",
    "Explain why the order of the steps matters and why always taking the likeliest word tends to loop.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`The last thing a transformer computes is one [[logit|logit]] for each word of its vocabulary, and a softmax turns those scores into probabilities. Nothing inside the weights says which word to emit. That choice is called **sampling** or **decoding**, it takes a few lines of code outside the network, and the same weights can behave very differently depending on how those lines are set.`,
    },
    { kind: "figure", id: "c9-sample" },
    { kind: "h", id: "temperature", text: "Temperature" },
    {
      kind: "p",
      md: String.raw`The [[temperature|temperature]] $T$ divides every score before the softmax:

$$p_i = \frac{e^{z_i / T}}{\sum_j e^{z_j / T}}$$

Take three scores, $z = (3, 1, 0)$. At $T = 1$ the probabilities are $0.844,\ 0.114,\ 0.042$. Double the temperature and the gaps between scores halve, giving $0.629,\ 0.231,\ 0.140$. Halve it and the gaps double, giving $0.980,\ 0.018,\ 0.002$. So **below 1 the distribution sharpens** towards the leader, and **above 1 it flattens** towards a coin toss among everything.

Dividing every score by the same positive number never changes their order, so temperature cannot promote a runner-up to first place. It only decides how much more likely the leader is than the rest. As $T$ shrinks towards 0 all the probability piles onto the largest score, and the code treats $T = 0$ as exactly that: always take the largest. This is **greedy decoding**, and it is no longer sampling at all.`,
    },
    { kind: "h", id: "cutting-the-tail", text: "Cutting the tail: top-k and top-p" },
    {
      kind: "p",
      md: String.raw`A real vocabulary has tens of thousands of words, and most of them are nonsense in any given spot. Each has a tiny probability, but together they can add up to a real chance of drawing one, and a single odd word then becomes part of the context for everything that follows. Two cuts remove the tail:

- [[top-k|**Top-k**]] keeps the $k$ most likely words and drops the rest.
- [[top-p|**Top-p**]] (also called nucleus sampling) keeps the smallest group of most-likely words whose probabilities add up to at least $p$. It always keeps at least one word.

After either cut the survivors are renormalised so that they add up to 1 again, and then one is drawn.

Here is a small example with six words at probabilities $0.40,\ 0.25,\ 0.15,\ 0.10,\ 0.06,\ 0.04$. Top-k with $k = 3$ keeps the first three, which hold $0.80$ of the mass, and renormalising gives $0.50,\ 0.3125,\ 0.1875$. Top-p with $p = 0.7$ adds words from the top until the running total reaches $0.7$: $0.40$, then $0.65$ (still short), then $0.80$. Three words are kept, the same ones, and again the leader renormalises to $0.40 / 0.80 = 0.50$.

The two cuts differ when the model's confidence changes. If one word holds $0.95$, top-p $0.9$ keeps only that word, while top-k with $k = 5$ still keeps four unlikely ones. If the model is unsure and a dozen words are about equal, top-p keeps all dozen and top-k with $k = 5$ throws most of them away. Top-p adapts the size of the kept group to the confidence of the model, and top-k does not.`,
    },
    { kind: "h", id: "the-order-matters", text: "The order matters" },
    {
      kind: "callout",
      tone: "warn",
      title: "The same settings can mean different things",
      md: String.raw`In this course's code the order is: divide by the temperature and take the softmax, then apply top-k, renormalise, then apply top-p to the renormalised numbers, renormalise again, then draw. Take the six probabilities above with top-k 4 followed by top-p $0.7$. Top-k keeps $0.40, 0.25, 0.15, 0.10$, which renormalise to $0.444, 0.278, 0.167, 0.111$. Now the running total reaches $0.7$ after only two words ($0.444 + 0.278 = 0.722$), so just two survive. Applied to the original numbers, top-p $0.7$ keeps three words. Inference engines do not all use the same order, and some let you choose it, so settings copied from one tool to another can quietly give different behaviour.`,
    },
    {
      kind: "p",
      md: String.raw`The next figure puts all three dials on the course's own small model. Pick a starting sentence, set the temperature, top-k and top-p, and step it forward one word at a time. The draws come from a seeded random generator, so the same settings and the same seed give the same text each time. The model's copy accuracy on the ledger sentences is 1.000, but that is measured by asking whether its single likeliest word was the right one, which is greedy behaviour. A ledger sentence starts with a list of items drawn at random, so starting from *ledger :* the model has no way to know the first list, and only the second list, after the semicolon, can be copied; the first item after the semicolon is simply the first item of the first list. Try a ledger start at a low temperature, then raise it and watch what happens once a word other than the likeliest one gets drawn: it becomes part of the context for every later step.`,
    },
    { kind: "figure", id: "c9-generate" },
    { kind: "h", id: "why-sample-at-all", text: "Why sample at all?" },
    {
      kind: "p",
      md: String.raw`Greedy decoding is repeatable and is often the right pick for arithmetic or code, where there is one correct continuation. For open-ended text it has a known weakness: once the most likely continuation is a phrase that has just appeared, the next step makes the same choice again, and nothing breaks the cycle. Holtzman and colleagues (see Readings) showed that the most probable text is dull and repetitive compared with what people write, and proposed top-p sampling as a cure. Sampling gives up a little precision and buys variety, and a way out of a loop.

Temperature and the two cuts also work together. A common pattern is a moderate temperature to allow some variety, with a cut to stop the drawn word from ever landing in the far tail. A **maximum output length** is a separate stop, a limit on how many words to generate before halting.`,
    },
  ],
  takeaways: [
    "The network outputs a distribution; picking a word from it is done by separate code, after the weights have finished their work.",
    "Temperature scales the scores before the softmax: below 1 sharpens, above 1 flattens, and 0 means greedy. It never changes the order of the words.",
    "Top-k keeps a fixed number of words, while top-p keeps the smallest group whose probability reaches $p$, so its size adapts to confidence.",
    "After a cut the survivors are renormalised, and the order of the steps changes the result, so the same numbers can mean different things in different tools.",
    "Greedy decoding is repeatable but tends to loop on open-ended text; sampling buys variety at some cost in precision.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "Temperature is set to 0. What do the top-k and top-p settings change?",
      options: [
        {
          md: "Nothing: with all probability already on one word, there is nothing left to cut",
          correct: true,
          why: "Temperature 0 means always take the largest score, so the distribution is a single word with probability 1. Both cuts keep that word, and the draw picks it.",
        },
        {
          md: "Top-k then decides how many words are tried before one is chosen",
          why: "Nothing is tried in turn. A cut only removes words from a distribution, and at temperature 0 the distribution has one word in it.",
        },
        {
          md: "Top-p can still let a lower word through if its probability is above $p$",
          why: "A word is kept by top-p only if it is needed to reach the total $p$, and the leader alone already holds probability 1.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "The temperature is raised to 3 with top-k set to 3. At most how many different words can be drawn?",
      options: [
        {
          md: "Three, the three most likely",
          correct: true,
          why: "A higher temperature flattens the probabilities, but the cut only keeps the three highest ones and sets every other word to zero, so nothing outside those three can be drawn.",
        },
        {
          md: "Every word in the vocabulary, since a high temperature makes them nearly equal",
          why: "That would be true with no cut. Top-k removes all but the top three words after the temperature has done its work, so the rest of the vocabulary has probability zero.",
        },
        {
          md: "Only one, because top-k always ends in the single best word",
          why: "Top-k with $k = 3$ keeps three words. Only a $k$ of 1 (or temperature 0) leaves a single word.",
        },
      ],
    },
    {
      id: "q3",
      prompt: "When the model is very confident, with one word near 0.97, how do top-k with $k = 5$ and top-p with $p = 0.9$ differ?",
      options: [
        {
          md: "Top-p keeps just the one word, while top-k keeps five",
          correct: true,
          why: "The leader alone already reaches 0.9, so the top-p group has size one. Top-k always keeps its five, whatever the model thinks.",
        },
        {
          md: "Both keep exactly one word, because the model is confident",
          why: "Top-k does not look at the probabilities when it counts. It keeps its $k$ words however confident the model is.",
        },
        {
          md: "Top-p keeps five words and top-k keeps one",
          why: "It is the other way round: top-k has a fixed size, while the size of the top-p group follows how much probability the leader holds.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Scores are $(3, 1, 0)$. At temperature 2, what probability does the top word get? Give it to 3 decimal places.`,
      answer: { type: "number", value: 0.6285317, tol: 0.01 },
      hint: String.raw`Divide the scores by 2 first, giving $(1.5, 0.5, 0)$, then take the softmax.`,
      solution: String.raw`$e^{1.5} = 4.482$, $e^{0.5} = 1.649$ and $e^{0} = 1$, so the total is $7.130$ and the top word gets $4.482 / 7.130 \approx 0.629$. At temperature 1 it had $0.844$, so doubling the temperature moved about 0.22 of probability onto the other two.`,
    },
    {
      id: "e2",
      prompt: String.raw`Six words have probabilities $0.40, 0.25, 0.15, 0.10, 0.06, 0.04$ (already sorted). How many words does top-p with $p = 0.7$ keep?`,
      answer: { type: "number", value: 3, tol: 0, abs: 0.001, unit: "words" },
      hint: "Add probabilities from the top until the running total first reaches 0.7.",
      solution: String.raw`The running totals are $0.40$, $0.65$, $0.80$. The total first reaches $0.7$ at the third word, so three are kept.`,
    },
    {
      id: "e3",
      prompt: String.raw`Now apply top-k with $k = 4$ first, renormalise, and only then top-p with $p = 0.7$ on the renormalised probabilities. What probability does the top word end up with? Give it to 3 decimal places.`,
      answer: { type: "number", value: 0.6153846, tol: 0.01 },
      hint: String.raw`After top-k the four words hold $0.90$ in total. Divide by that, then see how many words the running total needs to reach $0.7$.`,
      solution: String.raw`Top-k keeps $0.40, 0.25, 0.15, 0.10$, which renormalise to $0.444, 0.278, 0.167, 0.111$. The running total is $0.444$, then $0.722$, so top-p keeps two words. They hold $0.722$ together, and the leader becomes $0.444 / 0.722 \approx 0.615$. Cutting in the other order, with top-p alone, would keep three words and give the leader $0.50$.`,
    },
  ],
  readings: [
    {
      title: "The curious case of neural text degeneration",
      authors: "Holtzman, Buys, Du, Forbes, Choi",
      year: 2020,
      url: "https://arxiv.org/abs/1904.09751",
      why: "Introduces top-p (nucleus) sampling and shows why the likeliest text is repetitive and flat.",
    },
    {
      title: "Hierarchical neural story generation",
      authors: "Fan, Lewis, Dauphin",
      year: 2018,
      url: "https://arxiv.org/abs/1805.04833",
      why: "Top-k sampling used for open-ended story generation.",
    },
    {
      title: "Distilling the knowledge in a neural network",
      authors: "Hinton, Vinyals, Dean",
      year: 2015,
      url: "https://arxiv.org/abs/1503.02531",
      why: "Uses a softmax with a temperature to expose the relative sizes of the small probabilities, the same dial as here.",
    },
  ],
  tryIt: {
    text: "The Playground has a Temperature slider and a Max output tokens control. Ask it the same open-ended question several times at a low temperature and again at a high one, and compare how much the answers vary.",
    href: "/playground",
    label: "Open the Playground",
  },
  source: { smileyId: "c9", files: ["tutorlessons2.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
