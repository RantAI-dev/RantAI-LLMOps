import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley a3; files: tutorlessons.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) all of supervised learning in one picture: points of two colours, a network that starts out knowing nothing and is
 *     corrected a batch at a time by gradient descent
 *  2) figure a3-playground (datasets, noise, shape, activation, rate, features, gradients overlay, held-out points)
 *  3) heading "things worth trying"; circle: two hidden layers of four neurons separate it in a few hundred epochs; each small
 *     first-layer square is one straight cut; later layers combine them   [measured here: under 150 epochs]
 *  4) spiral with only x1, x2 is the hard one: thousands of epochs, may fail with four neurons per layer; the wide net gets there
 *     [measured: 2x4 still unsolved after 1,500 epochs; wide solves it by about 2,500]
 *  5) spiral with squares becomes easy because you did part of the network's job by supplying x1^2, x2^2, x1x2: feature
 *     engineering, and deep learning's history is stopping it
 *  6) learning rate too high (0.3): loss curve jumps, boundary thrashes; too low (0.005): crawls; only trying finds the middle
 *  7) aside: the gradient overlay (this figure's own addition) draws each connection again in green/red for the direction its last
 *     step moved it; early almost every link lit, later the lights go out = convergence seen from inside
 *  8) heading "what does not change at scale": a language model is this with three differences (tokens for points, attention as
 *     well as neurons, vastly more weights); the loop (forward, measure, error back, nudge every weight) is identical, and so is
 *     the failure with a too-high learning rate
 * Smiley product references: the "unlocks" pointer to its Benchmarks view is dropped. The "held-out points" and the gap between
 * the two loss curves are shown here too (Smiley's figure has them as well).
 */
const lesson: Lesson = {
  id: "a3",
  track: "a",
  title: "The playground",
  blurb:
    "Train a network yourself, right in this page, and watch its decision boundary bend. Everything later in the course is this loop, made bigger.",
  keywords: ["playground", "training", "dataset", "spiral", "xor", "hidden layer", "learning rate", "features", "gradient"],
  terms: ["neuron", "activation"],
  prereq: ["a1", "a2"],
  goals: [
    "Train a small network to separate two classes of points on a plane, and judge from the loss curve whether it is converging.",
    "Tell a learning rate that is too high from one that is too low, by what the loss and the boundary do.",
    "Say what a hand-made input such as $x_1^2$ contributes, and why large models stopped relying on them.",
    "Work out how many parameters a small dense network has.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Below is the whole of supervised learning in a single picture. Points of two colours lie on a plane, and the job is to tell them apart. The network begins knowing nothing, and each pass over the data corrects it a little, in small batches, by gradient descent.`,
    },
    { kind: "figure", id: "a3-playground" },
    { kind: "h", id: "things-worth-trying", text: "Experiments to run" },
    {
      kind: "p",
      md: String.raw`**Circle first.** With two hidden layers of four neurons, the default, the network separates the rings in under 150 epochs. Look at the little squares: each neuron in the first layer draws one straight cut of its own, the next layer combines and bends those cuts, and the output square is a weighted blend of what that layer produces.`,
    },
    {
      kind: "p",
      md: String.raw`**Then the spiral, using only $x_1$ and $x_2$.** This is the awkward one. With the default 2×4 shape it is still unsolved after 1,500 epochs and may never be. Pick the wide shape and it does get there, after a couple of thousand epochs.`,
    },
    {
      kind: "p",
      md: String.raw`**Spiral again, now with the squares added.** Suddenly it is manageable, but only because you did some of the network's work yourself by handing it $x_1^2$, $x_2^2$ and $x_1x_2$. That is feature engineering, and a good part of deep learning's history is the gradual end of doing it by hand.`,
    },
    {
      kind: "p",
      md: String.raw`**Finally, vary the learning rate.** Raise it to 0.3 on the spiral and the loss curve starts to lurch about while the boundary thrashes; the easy datasets are forgiving enough to hide this. Drop it to 0.005 and even the circle crawls. The right value lies somewhere between, and the only way to find out where is to try.`,
    },
    {
      kind: "callout",
      tone: "aside",
      title: "The gradients switch",
      md: String.raw`Tick it and each connection gets a coloured overlay: green where the last epoch pushed that weight up, red where it pushed it down, and brighter for bigger pushes. Early on most links glow. As the loss levels off the glow fades, and that fading is convergence seen from within.`,
    },
    { kind: "h", id: "what-stays-the-same-at-scale", text: "What stays the same at scale" },
    {
      kind: "p",
      md: String.raw`A language model differs from this in three ways: its inputs are tokens, not points; its layers contain attention as well as neurons; and it has a vastly larger number of weights. The loop is unchanged: run forward, measure the error, send it back, nudge every weight. So is the failure you can cause here by choosing too large a learning rate.`,
    },
  ],
  takeaways: [
    "Supervised learning is a single loop: run forward, measure the error, send it backwards, adjust every weight.",
    "A learning rate that is too high makes the loss lurch and the boundary thrash; one that is too low makes progress crawl.",
    "Features designed by hand can let a small model solve a hard problem; only learned features keep working as models grow.",
    "A language model follows the same loop, over tokens instead of points and with enormously more weights.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "On the spiral, adding $x_1^2$, $x_2^2$ and $x_1x_2$ as inputs makes training much easier. What explains it?",
      options: [
        {
          md: "You supplied by hand features that the network would otherwise have had to discover",
          correct: true,
          why: "That is the trade the field made. Features designed by people let small models cope with hard problems, whereas features that are learned let large models cope with nearly anything, which is why a language model is given nothing but token identities.",
        },
        {
          md: "The network got deeper, which lets it bend the boundary more",
          why: "Nothing about the depth changed. Only the input layer grew wider.",
        },
        {
          md: "In the original $x_1, x_2$ plane the spiral turned out to be separable by a straight line after all",
          why: "It did not: in that plane it is as tangled as before. It became easier in the larger space the extra features define, which is a different statement.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "During training the loss keeps leaping up and down, and the boundary swings wildly between epochs. Which change is the first to try?",
      options: [
        {
          md: "Lower the learning rate",
          correct: true,
          why: "The steps are so long that they jump across the bottom of the valley instead of settling into it, which is what you provoke at 0.3. Shorter steps let the loss settle.",
        },
        {
          md: "Widen the hidden layers by adding neurons",
          why: "Extra capacity does not cure overshooting: a wider network taking the same oversized steps bounces about just as much.",
        },
        {
          md: "Keep training for many more epochs",
          why: "Further steps of the same excessive size just keep overshooting. More time is not what is missing.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Count the parameters of a dense network that has two inputs, a first hidden layer of 4 neurons, a second hidden layer of 4 neurons and one output neuron, with every neuron carrying its own bias.`,
      answer: { type: "number", value: 37, tol: 0, abs: 0.5, unit: "parameters" },
      hint: "For each layer, count (inputs × outputs) weights, then add one bias per output.",
      solution: String.raw`The first layer has $2 \times 4 + 4 = 12$, the second $4 \times 4 + 4 = 20$, and the output layer $4 \times 1 + 1 = 5$. Together that is $12 + 20 + 5 = 37$.`,
    },
    {
      id: "e2",
      prompt: String.raw`Now give the same network the three extra inputs $x_1^2$, $x_2^2$ and $x_1x_2$, so it has five inputs, and change nothing else. How many parameters does it have?`,
      answer: { type: "number", value: 49, tol: 0, abs: 0.5, unit: "parameters" },
      hint: "Only the first layer is affected: it now takes 5 inputs.",
      solution: String.raw`The first layer becomes $5 \times 4 + 4 = 24$, while the other two layers still contribute $20 + 5 = 25$. The total is $49$, twelve more than before, and a spiral that turned easy. The gain came from the features, not from the parameter count.`,
    },
  ],
  readings: [
    {
      title: "Learning representations by back-propagating errors",
      authors: "Rumelhart, Hinton, Williams",
      year: 1986,
      url: "https://doi.org/10.1038/323533a0",
      why: "The paper that made this loop the standard one, with hidden units that find their own features.",
    },
    {
      title: "Efficient BackProp",
      authors: "LeCun, Bottou, Orr, Müller",
      year: 1998,
      url: "http://yann.lecun.com/exdb/publis/pdf/lecun-98b.pdf",
      why: "Practical advice on learning rates, scaling inputs and starting values, the very knobs the playground puts in your hands.",
    },
    {
      title: "Direct-manipulation visualization of deep networks",
      authors: "Smilkov, Carter, Sculley, Viégas, Wattenberg",
      year: 2017,
      url: "https://arxiv.org/abs/1708.03788",
      why: "The thinking behind interactive playgrounds of this kind, and what people take away from using them.",
    },
  ],
  source: { smileyId: "a3", files: ["tutorlessons.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
