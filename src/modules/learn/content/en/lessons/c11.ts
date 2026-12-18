import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c11; files: tutorlessons4.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) a model is described by a handful of integers (layers, width, MLP width, heads, key/value heads, vocabulary); the rest follows
 *  2) figure c11-shape: the form and the parameter table by line, with four presets
 *  3) where the parameters are: the MLP dominates, attention is next, the embedding is whatever is left; its share is larger in a small model
 *  4) grouped-query attention: fewer key/value heads shared by several query heads; weights barely change, the cache divides by the group size
 *  5) exercises (meta): a total from the shape; KV cache bytes per token; embedding share
 * Our own examples and numbers: the counting logic is src/modules/learn/lib/param-count.ts with its four verified presets
 * (Llama 2 7B 6,738,417,664; Mistral 7B v0.1 7,241,732,096; Llama 3 8B 8,030,261,248; Qwen3 4B 4,022,468,096). Worked example: Llama 3 8B.
 * Exercises: total of Mistral 7B v0.1 from its shape; KV cache GiB of Llama 2 7B at 4096 tokens; parameters saved by tying Llama 3 8B's head.
 * Smiley product references (its Quantise tab, the models it runs) are dropped.
 */
const lesson: Lesson = {
  id: "c11",
  track: "c",
  title: "The shape of a real model",
  blurb: "A handful of integers and some multiplication give you a model's parameter count, the memory it needs and much of its speed.",
  keywords: ["model shape", "parameter count", "grouped-query attention", "GQA", "KV cache", "tied embeddings", "config"],
  terms: ["gqa"],
  prereq: ["c10", "b4"],
  goals: [
    "Work out a model's parameter count from its number of layers, its width, the MLP width, the head counts and the vocabulary size.",
    "Work out the memory the key-value cache takes per token, with and without sharing key/value heads.",
    "Say which parts of a real model hold most of the parameters, and how tying the output head changes the count.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Open the configuration file of any open model and you find the same few integers: the number of **layers**, the **width** of the residual stream, the width of the **MLP**'s inner layer, the number of **query heads**, the number of **key/value heads**, and the **vocabulary** size. From those alone you can count every [[parameter|parameter]], work out how much memory the weights and the [[kv-cache|cache]] need, and estimate most of the cost of running it. Last lesson's circuits fix what a head computes, and this one counts what a whole model holds.`,
    },
    { kind: "figure", id: "c11-shape" },
    {
      kind: "p",
      md: String.raw`The figure has a form for the shape and a table that counts the parameters line by line. It starts with four real models, whose shapes are read from their published configuration files: Llama 2 7B, Mistral 7B v0.1, Llama 3 8B and Qwen3 4B. For three of them the total the form arrives at is exactly the number the model's page reports, and for Llama 2 7B it differs from the reported total by only 2,048 parameters out of 6.7 billion.`,
    },
    { kind: "h", id: "where-the-parameters-are", text: "Where the parameters are" },
    {
      kind: "p",
      md: String.raw`Let the width be $d$, the number of layers $L$, the number of query heads $H$ with head width $d_h$, key/value heads $K$, MLP width $F$ and vocabulary $V$. The lines of the table are:

- **Embedding**: $V d$, one row per word.
- **Queries**: $d \cdot H d_h$ per layer, and the **output projection** $H d_h \cdot d$.
- **Keys and values**: $d \cdot K d_h$ each per layer.
- **MLP**: three matrices of $d \times F$ per layer ([[swiglu|gated]]), so $3 d F$.
- **Normalisation gains**: $2d$ per layer, plus $d$ for the final norm (and $2 d_h$ more per layer for models that normalise queries and keys).
- **Output head**: $V d$ more, unless the head reuses the embedding (a *tied* head), which costs nothing extra.

Work it out for Llama 3 8B, with $V = 128{,}256$, $d = 4096$, $L = 32$, $H = 32$, $K = 8$, $d_h = 128$ and $F = 14{,}336$. One layer holds $16{,}777{,}216$ parameters each in the query and output matrices, $4{,}194{,}304$ each in the key and value matrices, $176{,}160{,}768$ in the MLP and $8{,}192$ in the gains, which comes to $218{,}112{,}000$. Thirty-two layers make $6{,}979{,}584{,}000$. The embedding and the untied head each hold $525{,}336{,}576$, and the final gain adds $4{,}096$. The total is **8,030,261,248**, exactly the published figure.

Look at where it sits. The MLPs hold about 70 % of all parameters, attention about 17 %, and the embedding and head together about 13 %. The MLP is the largest line in all four presets, and attention is next. The embedding is the part whose share depends on size: it grows like $V d$, while the layers grow like $L d^2$, so in a small model with a large vocabulary the embedding takes a bigger share, and tying the head to it saves a lot.`,
    },
    {
      kind: "callout",
      tone: "note",
      title: "Tied or untied",
      md: String.raw`A tied head multiplies by the embedding matrix turned around, so the same $V \times d$ numbers serve at both ends. Llama 3 8B keeps a separate head and pays $525{,}336{,}576$ parameters for it. Qwen3 4B ties it, which is why its table shows no cost on that line. The course's own small model is tied too, as lesson [c12](/learn/c12) counts.`,
    },
    { kind: "h", id: "grouped-query-attention", text: "Grouped-query attention" },
    {
      kind: "p",
      md: String.raw`The one shape that is not obvious is $K$, the number of key/value heads. In the plain design, called multi-head attention, $K = H$: every query head has its own key head and value head. With [[gqa|grouped-query attention]], $K$ is smaller than $H$ and each key/value head is shared by a group of $H / K$ query heads. Llama 3 8B has $H = 32$ and $K = 8$, so four query heads read the same keys and values.

Two things follow. The **weights** shrink by a modest amount, because only the key and value matrices get smaller: for Llama 3 8B, going from 32 key/value heads to 8 removes $805{,}306{,}368$ parameters, about a tenth of the model. The **cache** shrinks by three quarters, because what the cache holds is keys and values, never queries. For each token, each layer stores $2 K d_h$ numbers, so the bytes per token are

$$\text{cache per token} = 2 \cdot L \cdot K \cdot d_h \cdot \text{bytes per number}$$

At 2 bytes per number, Llama 2 7B ($L = 32$, $K = 32$, $d_h = 128$) needs $524{,}288$ bytes, half a megabyte, for every token of the conversation. Llama 3 8B and Mistral 7B ($L = 32$, $K = 8$) need $131{,}072$, a quarter of it. At 4096 tokens that is exactly 2 GiB for the first model and 0.5 GiB for each of the other two, and it is memory that must be held for as long as the conversation lasts. Set the key-value heads equal to the query heads and back in the figure, and compare how much the cache line moves with how much the table's total does.`,
    },
    {
      kind: "p",
      md: String.raw`The sharing costs some quality, but a small one, which is why most recent models use it. At the extreme, $K = 1$, every query head shares a single key head and value head; that is called multi-query attention, and the reading list has the paper that introduced it.`,
    },
  ],
  takeaways: [
    "Six integers (layers, width, MLP width, query heads, key/value heads, vocabulary), plus head width and tying for some models, settle the parameter count, the memory needed and a good part of the speed.",
    "The MLP holds the largest share of parameters, attention comes next, and the embedding depends on vocabulary and width.",
    "A tied output head reuses the embedding and costs no extra parameters; an untied one costs another $V \\times d$.",
    "In grouped-query attention each key/value head serves $H/K$ query heads: the weights shrink by a modest amount, and the cache falls by the same factor as the number of key/value heads.",
    "Cache per token is $2 L K d_h \\times$ bytes per number, so it does not depend on the number of query heads.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "Two models have the same width, layers and 32 query heads, but one has 32 key/value heads and the other 8. Which of these differs the most?",
      options: [
        {
          md: "The key-value cache per token, which is four times smaller for the second",
          correct: true,
          why: "The cache holds keys and values, and the second model keeps a quarter as many of them. Queries are used within the step and never stored.",
        },
        {
          md: "The parameter count, which is four times smaller for the second",
          why: "Only the key and value matrices shrink, so the total falls by about a tenth, not by a factor of four.",
        },
        {
          md: "The number of attention scores computed, which is four times smaller for the second",
          why: "Every query head still scores every earlier position, so the number of scores is the same. The saving is in the stored keys and values.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "Why does the table for Qwen3 4B show no parameters for the output head?",
      options: [
        {
          md: "Its head is tied: it reuses the embedding matrix, which is already counted",
          correct: true,
          why: "The head multiplies by the embedding turned around, so the numbers are shared and counted once, on the embedding line.",
        },
        {
          md: "A model that normalises queries and keys does not need an output head",
          why: "Every language model needs a map from the final vector to scores for the vocabulary. Qwen3 has one, it just shares its numbers.",
        },
        {
          md: "Its vocabulary is too large for the head to be counted",
          why: "A large vocabulary makes a head expensive, which is a reason to tie it. It does not make the head disappear.",
        },
      ],
    },
    {
      id: "q3",
      prompt: "In all four presets of the figure, which single line of the table is the largest?",
      options: [
        {
          md: "The MLP, with its three matrices per layer",
          correct: true,
          why: "For Llama 3 8B the MLP alone is about 5.6 billion of the 8.0 billion parameters, and the same is true of the other three: its three $d \\times F$ matrices outweigh any other line.",
        },
        {
          md: "Attention, since it is the defining part of the transformer",
          why: "Attention defines the architecture, but its four matrices per layer hold less than the MLP's three wider ones.",
        },
        {
          md: "The embedding, because the vocabularies are so large",
          why: "A vocabulary of tens or hundreds of thousands is large, but the embedding is still under a tenth of the total in each of these models.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Mistral 7B v0.1 has $V = 32{,}000$, $d = 4096$, $L = 32$, $H = 32$ query heads and $K = 8$ key/value heads of width $d_h = 128$, MLP width $F = 14{,}336$, an untied head, and no biases. Count its parameters, including two normalisation gains per layer and the final gain.`,
      answer: { type: "number", value: 7241732096, tol: 0.001, unit: "parameters" },
      hint: String.raw`Per layer: queries and output $2 \times 4096 \times 4096$, keys and values $2 \times 4096 \times 1024$, MLP $3 \times 4096 \times 14336$, gains $2 \times 4096$. Then $V d$ twice and $d$ once.`,
      solution: String.raw`Per layer, attention is $33{,}554{,}432 + 8{,}388{,}608 = 41{,}943{,}040$, the MLP is $176{,}160{,}768$, and the gains are $8{,}192$, so $218{,}112{,}000$. Over 32 layers that is $6{,}979{,}584{,}000$. The embedding and the untied head are $32{,}000 \times 4096 = 131{,}072{,}000$ each, and the last gain is $4{,}096$, giving $7{,}241{,}732{,}096$, the published total.`,
    },
    {
      id: "e2",
      prompt: String.raw`Llama 2 7B has $L = 32$, $K = 32$ key/value heads and $d_h = 128$. At 2 bytes per number, how many GiB of key-value cache does a conversation of 4096 tokens need? (1 GiB $= 1024^3$ bytes.)`,
      answer: { type: "number", value: 2, tol: 0, abs: 0.001, unit: "GiB" },
      hint: String.raw`Bytes per token $= 2 \cdot L \cdot K \cdot d_h \cdot 2$. Multiply by 4096 and divide by $1024^3$.`,
      solution: String.raw`Per token, $2 \times 32 \times 32 \times 128 \times 2 = 524{,}288$ bytes. For 4096 tokens that is $524{,}288 \times 4096 = 2{,}147{,}483{,}648$ bytes, exactly $2$ GiB. With 8 key/value heads, as in Llama 3 8B, it would be a quarter of that.`,
    },
    {
      id: "e3",
      prompt: String.raw`Llama 3 8B ($V = 128{,}256$, $d = 4096$) has an untied head. How many parameters would it save if the head were tied to the embedding?`,
      answer: { type: "number", value: 525336576, tol: 0.001, unit: "parameters" },
      hint: "A tied head costs nothing, so the saving is the size of the head matrix.",
      solution: String.raw`The head is a $4096 \times 128{,}256$ matrix, so tying it removes $128{,}256 \times 4096 = 525{,}336{,}576$ parameters, about 6.5 % of the model's $8{,}030{,}261{,}248$.`,
    },
  ],
  readings: [
    {
      title: "GQA: training generalized multi-query transformer models from multi-head checkpoints",
      authors: "Ainslie, Lee-Thorp, de Jong, Zemlyanskiy, Lebron, Sanghai",
      year: 2023,
      url: "https://arxiv.org/abs/2305.13245",
      why: "How to share key/value heads among groups of query heads, and what that trades between quality and cache size.",
    },
    {
      title: "Fast transformer decoding: one write-head is all you need",
      authors: "Shazeer",
      year: 2019,
      url: "https://arxiv.org/abs/1911.02150",
      why: "Multi-query attention, the extreme case with one key/value head for all queries, and why it speeds up decoding.",
    },
    {
      title: "Mistral 7B",
      authors: "Jiang et al.",
      year: 2023,
      url: "https://arxiv.org/abs/2310.06825",
      why: "A 7-billion-parameter model that uses grouped-query attention, with its architecture table.",
    },
  ],
  source: { smileyId: "c11", files: ["tutorlessons4.js", "tutorlessons-meta1.js"] },
};

export default lesson;
