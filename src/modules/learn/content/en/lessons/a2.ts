import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley a2; files: tutorlessons.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) take one row of the previous lesson's matrix, give it a constant of its own (the bias) and pass the result through a
 *     function that bends: that is a neuron, the smallest unit with an "opinion"
 *  2) figure a2-neuron; weights turn the line, bias slides it; weights give the direction the neuron cares about, bias gives
 *     how much of that direction is enough; "a direction and a threshold"
 *  3) heading: why there has to be a squash: without the activation a stack of linear layers collapses into one; the
 *     activation is the only non-linear part, and everything beyond a single matrix comes from it
 *  4) figure a2-acts
 *  5) note: the slope matters as much as the value: gradients travel backwards through these functions, and one multiplied by
 *     a near-zero slope arrives as nearly nothing; a sigmoid saturated at 0.99 has slope 0.01 and has stopped learning; the
 *     oldest failure mode, and why ReLU (slope exactly 1 on the positive side) took over
 *  6) heading: a layer is several cuts at once: one neuron = one cut; a layer cuts several times and the next layer combines
 *     the cuts with its own weights; a strip is two cuts, a box four, a circle as many as you pay for
 *  7) figure a2-layer
 * Smiley product references: none in this lesson.
 */
const lesson: Lesson = {
  id: "a2",
  track: "a",
  title: "The neuron, and the bend",
  blurb:
    "Take a row of weights, add a bias, and finish with a bending function: that is a neuron. It divides the plane into two sides, and several together can enclose a region.",
  keywords: ["neuron", "weights", "bias", "activation", "tanh", "relu", "sigmoid", "squash", "saturation"],
  terms: ["neuron", "activation"],
  prereq: ["a1"],
  goals: [
    "Evaluate a neuron for given weights, bias, activation and input.",
    "Locate the point where a neuron's boundary meets an axis, and describe what the weights do versus what the bias does.",
    "Get the slope of a sigmoid from its own output, and say why a neuron stuck at an extreme stops learning.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Start from a single row of the matrix in the last lesson. Attach one extra number to it, the **bias**, and bend the total with a non-linear function. What you have built is a [[neuron|neuron]], the smallest part of a network that can be said to hold an opinion.`,
    },
    { kind: "figure", id: "a2-neuron" },
    {
      kind: "p",
      md: String.raw`Drag the weights and the line swings around; drag the bias and it slides sideways without turning. The weights fix the *direction* the neuron pays attention to, and the bias fixes *how much* of that direction counts as enough. If you remember only one thing, remember that a neuron is a direction plus a threshold.`,
    },
    { kind: "h", id: "why-a-network-needs-a-squash", text: "Why a network needs a squash" },
    {
      kind: "p",
      md: String.raw`Take the [[activation|activation]] away and you are back at the problem from lesson 1: layers stacked on layers collapse into a single one. Of all the parts of a network, only the activation is non-linear, so whatever a network can do that a single matrix cannot comes from there.`,
    },
    { kind: "figure", id: "a2-acts" },
    {
      kind: "callout",
      tone: "note",
      title: "The slope counts as much as the value",
      md: String.raw`Training pushes gradients backwards through each of these functions. Where the slope is nearly zero, the gradient passing through is crushed to almost nothing. A sigmoid that has settled at 0.99 has a slope of just 0.01, so that neuron has effectively stopped learning. It is among the oldest problems in the field, and ReLU, whose slope is exactly 1 for positive inputs, took over largely because of it.`,
    },
    { kind: "h", id: "a-layer-makes-several-cuts", text: "A layer makes several cuts at once" },
    {
      kind: "p",
      md: String.raw`One neuron makes one cut. A layer of neurons makes several, and the layer after it combines those cuts using weights of its own. Two cuts give a strip and four give a box, and a circle needs as many cuts as you are prepared to pay for.`,
    },
    { kind: "figure", id: "a2-layer" },
  ],
  takeaways: [
    "A neuron computes a weighted total of its inputs, adds a bias, and bends the result with an activation function.",
    "Weights decide which direction the neuron responds to; the bias decides how far along that direction the response switches on.",
    "Activations are the sole source of non-linearity; take them away and the whole stack equals one matrix.",
    "The sigmoid's slope equals $s(1-s)$, which is tiny whenever the output is close to 0 or 1, so gradients through a saturated sigmoid nearly disappear. This is a large part of why ReLU displaced it.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "Across almost the whole training set, a hidden neuron outputs about 0.999. What does that mean in practice?",
      options: [
        {
          md: "Learning has all but halted for it, as the gradient reaching it is nearly zero",
          correct: true,
          why: "The neuron is saturated. Near either end of a sigmoid or tanh the curve is almost flat, which shrinks any incoming gradient toward zero, so its weights hardly change. Much of the design effort around starting values, normalisation layers and ReLU-type activations is aimed at preventing exactly this.",
        },
        {
          md: "It has mastered its feature, so training can lock it in place",
          why: "If the output never varies it tells you nothing about the input, so the unit is useless rather than complete.",
        },
        {
          md: "It will take over the next layer, because its activation is the highest",
          why: "That would need a big weight downstream, and because the value hardly varies, the next layer can absorb it into its own bias and carry on without it.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "Suppose every weight of a neuron, and its bias, is multiplied by two. How does the neuron's boundary line change?",
      options: [
        {
          md: "The line does not move; the output simply switches faster as you cross it",
          correct: true,
          why: String.raw`Multiplying the equation by two, $2w \cdot x + 2b = 0$, leaves its solutions unchanged, so the line stays. What does change is sharpness: since $z$ doubles at every point, a sigmoid or tanh covers its rise in half the distance.`,
        },
        {
          md: "It moves out to double its distance from the origin while keeping its angle",
          why: "To shift a line the bias has to change compared with the weights; scaling both by the same factor keeps their ratio, and hence the line, as it was.",
        },
        {
          md: "It rotates, since the weight vector is now different",
          why: "A rotation needs the weight vector to point somewhere else, but doubling a vector only lengthens it.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Consider a sigmoid neuron with weights $w = (2, -1)$ and bias $b = 0.5$. Find its output when the input is $x = (1, 3)$. Round to 3 decimal places.`,
      answer: { type: "number", value: 0.37754, tol: 0.005 },
      hint: String.raw`Get the pre-activation score $z$ first (weighted sum plus bias), then feed it to $\sigma(z) = 1/(1+e^{-z})$.`,
      solution: String.raw`Here $z = 2 \cdot 1 + (-1) \cdot 3 + 0.5 = -0.5$, and then $\sigma(-0.5) = 1/(1 + e^{0.5}) = 1/2.6487 \approx 0.3775$. Since this is under one half, the input falls on the negative side of the neuron's line.`,
    },
    {
      id: "e2",
      prompt: String.raw`Use that neuron again ($w = (2, -1)$, $b = 0.5$). Its boundary is the line $w \cdot x + b = 0$. At which value of $x_1$ does this line meet the horizontal axis, where $x_2 = 0$?`,
      answer: { type: "number", value: -0.25, tol: 0, abs: 0.0005 },
      hint: String.raw`Substitute $x_2 = 0$ and solve the remaining equation $2x_1 + 0.5 = 0$.`,
      solution: String.raw`Solving $2x_1 + 0.5 = 0$ gives $x_1 = -0.25$. A bias of 1.5 would instead put the crossing at $-0.75$ with the line at the same angle, which shows how the roles split: the bias shifts the line and the weights rotate it.`,
    },
    {
      id: "e3",
      prompt: String.raw`A sigmoid neuron currently outputs 0.99. Use $\sigma'(z) = \sigma(z)(1-\sigma(z))$ to find its slope.`,
      answer: { type: "number", value: 0.0099, tol: 0, abs: 0.00005 },
      hint: "Take the output, subtract it from 1, and multiply the two numbers.",
      solution: String.raw`The product $0.99 \times 0.01$ is $0.0099$, so a gradient passing through is cut to roughly 1% of its size, which is the saturation described earlier. A ReLU working on a positive input would pass it along unchanged.`,
    },
  ],
  readings: [
    {
      title: "The perceptron: a probabilistic model for information storage and organization in the brain",
      authors: "Rosenblatt",
      year: 1958,
      url: "https://doi.org/10.1037/h0042519",
      why: "The first weighted-sum-with-a-threshold unit. Replace its step with a smooth activation and you have the neuron described here.",
    },
    {
      title: "Deep sparse rectifier neural networks",
      authors: "Glorot, Bordes, Bengio",
      year: 2011,
      url: "https://proceedings.mlr.press/v15/glorot11a.html",
      why: "Shows why ReLU's constant slope of 1 lets deep networks learn where saturating activations stall.",
    },
    {
      title: "Approximation by superpositions of a sigmoidal function",
      authors: "Cybenko",
      year: 1989,
      url: "https://doi.org/10.1007/BF02551274",
      why: "A proof that one hidden layer, if wide enough, can approximate any region you care to draw: the remark about cuts and circles, stated exactly.",
    },
  ],
  source: { smileyId: "a2", files: ["tutorlessons.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
