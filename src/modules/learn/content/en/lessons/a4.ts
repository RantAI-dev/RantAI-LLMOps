import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley a4; files: tutorlessons.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) training needs one number per weight: if this weight rises a little, does the loss go up or down, and by how much; that is
 *     the gradient; learning = compute it, step the other way, repeat
 *  2) figure a4-descent; the walker has no map, only the slope where it stands, and steps downhill by a fixed multiple of it; fine
 *     for a simple curve; on a bumpy one the start decides the end, and in a real model with vastly more dimensions it still does
 *  3) heading: backprop is the chain rule with bookkeeping; the naive way re-runs the network once per weight; backprop gets all of
 *     them in one backward pass because each layer hands the previous one a single vector
 *  4) figure a4-chain; two rules: through a node, multiply what came back by the node's local slope; into a weight, the gradient is
 *     what came back times what went in; every architecture is these two rules on another arrangement of multiplications
 *  5) note: training costs about three times inference: forward computes each layer once; backward computes two things per layer
 *     (gradient for the inputs, to keep going, and for the weights, to learn), so about 1 + 2 = 3 passes of arithmetic
 *  6) heading: momentum in a sentence: follow a running average of recent slopes instead of the current one; in a long narrow
 *     valley the sideways wobble averages out while the downhill part builds up; the playground uses plain steps
 * Smiley product references: the pointer to Track B is dropped (and the "Track D" pretraining reference is kept generic).
 */
const lesson: Lesson = {
  id: "a4",
  track: "a",
  title: "How it learns: gradients and backpropagation",
  blurb:
    "Where the weight updates come from: a gradient for every weight, obtained by running the error back through the same operations that produced it.",
  keywords: ["gradient descent", "backpropagation", "chain rule", "learning rate", "loss", "momentum", "training cost"],
  terms: ["parameter", "gradient"],
  prereq: ["a2", "a3"],
  goals: [
    "Carry out a single gradient-descent update by hand when the loss depends on one weight.",
    "Apply the two backpropagation rules, one for passing back through a node and one for reaching a weight, to find that weight's gradient.",
    "Explain why one training step costs about as much as three forward passes.",
    "State what momentum averages and why this pays off in a long, thin valley.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Training needs a figure for every weight: *if this weight were increased slightly, would the loss rise or fall, and at what rate?* That figure is the [[gradient|gradient]]. Learning amounts to computing it, stepping in the opposite direction, and doing so again and again.`,
    },
    { kind: "figure", id: "a4-descent" },
    {
      kind: "p",
      md: String.raw`Notice what the walker does not have: a map. It feels the slope under its feet and takes a step downhill proportional to it. On a smooth bowl this is all it needs. On a bumpy curve the starting point decides where it ends up, and in a real model with millions to billions of dimensions in place of one, that remains true.`,
    },
    { kind: "h", id: "backpropagation-is-the-chain-rule-with-bookkeeping", text: "Backpropagation is the chain rule with bookkeeping" },
    {
      kind: "p",
      md: String.raw`Getting each gradient the obvious way would mean running the whole network again for every single weight. Backpropagation obtains all of them with one backward pass, because the chain rule lets every layer hand just one vector to the layer before it.`,
    },
    { kind: "figure", id: "a4-chain" },
    {
      kind: "p",
      md: String.raw`Two rules do all the work:

- **Through a node:** multiply the signal that came back by that node's own local slope.
- **Into a weight:** its gradient is the signal that came back times the value that went in.

Every architecture a learner is likely to meet merely rearranges multiplications, and the same two rules handle each arrangement.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "Why a training step costs about three forward passes",
      md: String.raw`A forward pass computes each layer once. The backward pass does two jobs at every layer: it finds the gradient with respect to the layer's inputs, so the signal can keep travelling back, and the gradient with respect to its weights, which is what learning needs. That makes roughly one pass forward plus two back, about three passes' worth of arithmetic, a figure worth remembering whenever the cost of training is discussed.`,
    },
    { kind: "h", id: "momentum-in-one-sentence", text: "Momentum in a sentence" },
    {
      kind: "p",
      md: String.raw`Plain descent uses only the slope at the current point, while momentum follows a running average of the recent slopes. Loss surfaces often contain long, narrow valleys, and there the sideways wobbles cancel in the average whereas the downhill component builds up. The playground takes plain steps without momentum, but real optimisers essentially never do.`,
    },
  ],
  takeaways: [
    "The gradient says, for each weight, which way the loss changes and how fast; descent steps in the opposite direction.",
    "Backpropagation is the chain rule with bookkeeping: one backward sweep yields all the gradients at once.",
    "Passing back through a node scales the signal by that node's local slope; on reaching a weight, the gradient is the incoming signal times the input that weight saw.",
    "A training step costs about three forward passes: one forward and two in the backward direction (for the inputs and for the weights).",
    "Momentum steps along a smoothed record of recent slopes, so back-and-forth wobble cancels out while steady progress downhill builds up.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "How can a single backward pass give the gradients of all the weights?",
      options: [
        {
          md: "Each layer passes back a single vector: the gradient at its own inputs",
          correct: true,
          why: "This is the chain rule organised so that nothing is repeated. Earlier layers need only the gradient at the next layer's inputs, so the whole job costs one pass instead of one pass per weight.",
        },
        {
          md: "Most of the weights have a gradient of exactly zero and can be skipped",
          why: "Dense layers have almost no zero gradients, and sparsity is a different topic anyway.",
        },
        {
          md: "The loss is recomputed once for each weight, with all those runs done in parallel",
          why: "That is the naive approach backpropagation exists to avoid; running in parallel does not remove millions of forward passes per step.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "What does backpropagation itself do?",
      options: [
        {
          md: "It works out how the loss changes with each weight",
          correct: true,
          why: "Its whole purpose is to compute derivatives. What is then done with them, whether a plain step, momentum or Adam, is the optimiser's business and lives in separate code.",
        },
        {
          md: "It changes every weight",
          why: "Updating weights belongs to gradient descent or Adam. All that backpropagation contributes is the gradient they consume.",
        },
        {
          md: "It chooses a learning rate for each weight from its gradients",
          why: "An adaptive optimiser such as Adam does that, working from the gradients. Backpropagation just produces them.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`The loss is $L(w) = (w - 3)^2$. Starting at $w = 1$ with a learning rate of 0.1, where is $w$ after one step of gradient descent?`,
      answer: { type: "number", value: 1.4, tol: 0, abs: 0.0005 },
      hint: String.raw`The slope is $dL/dw = 2(w - 3)$, and the update is $w \leftarrow w - \eta \, dL/dw$.`,
      solution: String.raw`At $w = 1$ the slope is $2(1 - 3) = -4$, so the step lands at $1 - 0.1 \times (-4) = 1.4$. The walker has moved 0.4 towards the minimum at 3.`,
    },
    {
      id: "e2",
      prompt: String.raw`Take a model with a single weight that outputs $h = wx$, scored by the loss $L = (h - t)^2$. With $x = 2$, $w = 0.5$ and $t = 3$, find $\partial L / \partial w$.`,
      answer: { type: "number", value: -8, tol: 0, abs: 0.0005 },
      hint: String.raw`Going back through the loss gives $\partial L/\partial h = 2(h - t)$. Then, into the weight, multiply by what went in, which is $x$.`,
      solution: String.raw`Forward, $h = 0.5 \times 2 = 1$. Back through the loss, $\partial L/\partial h = 2(1 - 3) = -4$. Into the weight, $-4 \times x = -4 \times 2 = -8$. The sign is negative, so raising $w$ would lower the loss.`,
    },
    {
      id: "e3",
      prompt: String.raw`Suppose a model with 4 billion parameters spends roughly $8 \times 10^9$ operations on each token in a forward pass. Applying the rule of one forward plus two backward passes, about how many operations does one training token cost? (Type it like 2.4e10.)`,
      answer: { type: "number", value: 2.4e10, tol: 0.02, unit: "operations" },
      hint: "Think of three forward passes' worth.",
      solution: String.raw`Three times $8 \times 10^9$ is $2.4 \times 10^{10}$ operations. This is the familiar $6N$ per token ($2N$ forward and $4N$ backward) used to price a pretraining run.`,
    },
  ],
  readings: [
    {
      title: "Learning representations by back-propagating errors",
      authors: "Rumelhart, Hinton, Williams",
      year: 1986,
      url: "https://doi.org/10.1038/323533a0",
      why: "Presents backpropagation as the chain rule applied one layer at a time, which is the pair of rules above in their original form.",
    },
    {
      title: "Automatic differentiation in machine learning: a survey",
      authors: "Baydin, Pearlmutter, Radul, Siskind",
      year: 2018,
      url: "https://arxiv.org/abs/1502.05767",
      why: "Why reverse-mode differentiation gives every gradient for roughly the price of one extra pass, and how software frameworks do it.",
    },
    {
      title: "On the importance of initialization and momentum in deep learning",
      authors: "Sutskever, Martens, Dahl, Hinton",
      year: 2013,
      url: "https://proceedings.mlr.press/v28/sutskever13.html",
      why: "Momentum measured on real networks, and an explanation of why it matters on valley-shaped loss surfaces.",
    },
  ],
  source: { smileyId: "a4", files: ["tutorlessons.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
