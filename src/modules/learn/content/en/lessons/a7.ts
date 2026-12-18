import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley a7; files: tutorlessons4.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) capacity lets a model reproduce a finite training set to the last point, noise and all; that is the failure to avoid
 *  2) figure a7-gap; train both: the small network's curves stay together (not enough capacity to memorise noise, so it learns the
 *     signal); the large one's training loss keeps falling and its held-out loss turns back up (it learns the particular noise)
 *  3) heading, what to do: more data (most reliable, usually costliest; raise the training points control and the gap closes with
 *     the model unchanged); stop earlier (the held-out curve has a minimum, the model there is the best the run produced, which is
 *     the reason a validation split is needed); penalise complexity (L1/L2 costs on weights; dropout); a smaller model
 *  4) note: at frontier scale held-out loss can keep improving past the point of memorisation; active research
 *  5) heading, why it matters for language models: headline scores are held-out measurements with a spread
 * Measured here: with the figure's defaults (noise 0.45, 100 points), the large net's held-out loss bottoms out and climbs back,
 * the small one's does not (asserted in nn.test.ts).
 * Smiley product references: the pointer to a later evaluation lesson is kept generic; the playground's L1/L2 options do not exist
 * in this figure, so the remedies are described without pointing at controls.
 */
const lesson: Lesson = {
  id: "a7",
  track: "a",
  title: "Generalisation, and the gap",
  blurb: "Matching the data you already have is simple. The real question is how the model fares on data it has not met.",
  keywords: ["overfitting", "generalisation", "held out", "validation", "capacity", "early stopping", "regularisation", "dropout"],
  terms: ["dropout"],
  prereq: ["a3", "a5"],
  goals: [
    "Pick which saved model of a run to keep by reading its held-out curve (early stopping).",
    "Say why a high-capacity model can reproduce random noise perfectly, and why that is a problem and not an achievement.",
    "Work out an L2 penalty and state which weights it punishes.",
    "Name the four usual ways to close a growing gap, and the situation each suits.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`A model with plenty of capacity can be bent to pass through every one of a finite set of training points, random scatter included. This is not a success. It is the very thing that the practice of holding data back exists to catch.`,
    },
    { kind: "figure", id: "a7-gap" },
    {
      kind: "p",
      md: String.raw`Run both networks and compare. The small one has too little room to memorise the scatter, so it settles for the underlying pattern, and its two curves remain near each other. In the large one, training loss goes on dropping, but the held-out loss bottoms out and turns upward: the network is now absorbing details peculiar to the specific points it saw.`,
    },
    { kind: "h", id: "what-to-do-about-it", text: "What can be done" },
    {
      kind: "p",
      md: String.raw`- **More data.** The surest remedy, though normally the most expensive. In the figure, raise the number of training points and the gap narrows while the model stays as it was.
- **Stop sooner.** The held-out curve has a low point, and the network as it stood there is the best one the run produced. Without a validation split you could not find it.
- **Penalise complexity.** An L1 or L2 term charges the loss for big weights, while [[dropout|dropout]] randomly turns units off so the network cannot depend on any one of them.
- **Use a smaller model.** This is always an option, and a good first thing to try.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "At the frontier, the picture changes",
      md: String.raw`Two things complicate the picture at very large scale. Language-model pretraining shows most of its text only once, so the gap between seen and unseen data hardly opens at all. And very large networks can fit their training data exactly and still improve on unseen data as they grow, an effect called double descent. Researchers are still working out why. Take the figure as a sound rule of thumb, not as everything there is to say.`,
    },
    { kind: "h", id: "why-this-belongs-in-a-course-on-language-models", text: "Why this matters for language models" },
    {
      kind: "p",
      md: String.raw`The score quoted for any model is a measurement on held-back data, and each such score comes with some uncertainty. A later lesson on measuring models looks at that uncertainty. This lesson covers the earlier question of why data is held back at all.`,
    },
  ],
  takeaways: [
    "Matching the training set is easy; only a held-out measurement shows whether the model has learned anything general.",
    "The model worth keeping is the one at the lowest held-out loss, not the final one.",
    "To narrow the gap: get more data, stop earlier, penalise complexity, or shrink the model.",
    "At huge scale, models can improve on unseen data even after memorising becomes possible, so the simple picture is a starting point and not a complete account.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "During a run the training loss keeps decreasing, while the held-out loss has been climbing for some time. Which saved model is the best?",
      options: [
        {
          md: "The checkpoint taken at the lowest held-out loss",
          correct: true,
          why: "Stopping there is called early stopping, and it explains the validation split. After that point the network is only picking up the noise in its training data.",
        },
        {
          md: "The most recent one, because training loss is still going down",
          why: "Once the held-out curve turned upward, the falling training loss no longer told you anything useful.",
        },
        {
          md: "The one where the two curves are closest together",
          why: "That tends to be right at the start, when both losses are bad. Watch the gap as a warning sign, but do not treat it as the target.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "After trying forty configurations you keep the one with the top validation score. How far can you trust that score as a forecast?",
      options: [
        {
          md: "It leans optimistic, since using it to choose turned it into part of the fitting",
          correct: true,
          why: "The best of forty measurements includes a share of luck. The validation set has helped pick the configuration, so only data that no decision has touched gives a fair estimate.",
        },
        {
          md: "It is a fair, unbiased forecast for unseen data",
          why: "That holds only if a single configuration had been measured. The top of forty noisy scores is pushed upwards.",
        },
        {
          md: "Nothing, as validation scores carry no meaning",
          why: "They are useful for ranking options. They cease to be a fair report once they have been used to make the choice.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Across epochs 1 to 7 a run records held-out losses of 2.31, 1.94, 1.72, 1.55, 1.49, 1.52 and 1.64, and its training loss drops each epoch. After which epoch do you save the model?`,
      answer: { type: "number", value: 5, tol: 0, abs: 0.5, unit: "epoch" },
      hint: "Early stopping keeps the model at the held-out minimum.",
      solution: String.raw`The lowest held-out loss, 1.49, occurs at epoch 5. Past it the held-out figure climbs even though training loss continues to fall, which means the network has begun fitting noise.`,
    },
    {
      id: "e2",
      prompt: String.raw`Some polynomial passes exactly through any 10 points whose $x$ values are all different, provided it has sufficient coefficients. What is the smallest number of coefficients that suffices?`,
      answer: { type: "number", value: 10, tol: 0, abs: 0.5, unit: "coefficients" },
      hint: String.raw`With $n + 1$ coefficients (degree $n$) you can hit $n + 1$ points.`,
      solution: String.raw`Degree 9 works, giving 10 coefficients, one adjustable number for every point. The fit has no training error, and with noisy data it usually oscillates between the points, like a small copy of the large network above.`,
    },
    {
      id: "e3",
      prompt: String.raw`The L2 penalty is the term $\lambda \sum_i w_i^2$, added onto the loss. With $\lambda = 0.01$ and the weights $(3, -4)$, how much does it add?`,
      answer: { type: "number", value: 0.25, tol: 0, abs: 0.0005 },
      hint: String.raw`Square every weight, add them, then scale by $\lambda$.`,
      solution: String.raw`$3^2 + (-4)^2 = 25$, and $0.01 \times 25 = 0.25$. Its gradient, $2\lambda w$, tugs each weight towards zero by an amount that grows with its size, so large weights are punished hardest.`,
    },
  ],
  readings: [
    {
      title: "Dropout: a simple way to prevent neural networks from overfitting",
      authors: "Srivastava, Hinton, Krizhevsky, Sutskever, Salakhutdinov",
      year: 2014,
      url: "https://jmlr.org/papers/v15/srivastava14a.html",
      why: "The regulariser mentioned above, and why dropping units at random narrows the gap.",
    },
    {
      title: "Understanding deep learning requires rethinking generalization",
      authors: "Zhang, Bengio, Hardt, Recht, Vinyals",
      year: 2017,
      url: "https://arxiv.org/abs/1611.03530",
      why: "Networks that can fit random labels perfectly: capacity alone cannot explain why they generalise on real data.",
    },
    {
      title: "Deep double descent: where bigger models and more data hurt",
      authors: "Nakkiran et al.",
      year: 2019,
      url: "https://arxiv.org/abs/1912.02292",
      why: "The odd behaviour at scale mentioned in the note: held-out error that falls a second time beyond the interpolation point.",
    },
  ],
  source: { smileyId: "a7", files: ["tutorlessons4.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
