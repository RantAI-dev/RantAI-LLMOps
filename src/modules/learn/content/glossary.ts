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
};
