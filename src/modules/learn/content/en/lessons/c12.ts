import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley c12; files: tutorlessons-x.js (body, quiz, inline meta)
 * concepts, in order:
 *  1) the whole model as one short program: the pieces of track C assembled (embedding, pre-norm blocks with RoPE attention and a gated MLP,
 *     final norm, tied head)
 *  2) heading, the weights: every tensor lives in one place and its shape fixes its parameter count
 *  3) heading, the forward pass: RMSNorm, rotation of queries and keys, causal mask, softmax, residual adds, gated MLP, tied head
 *  4) heading, counting every parameter: a sum of products over the listing's shapes; figure c12-count shows the lines for the micro config (22,048)
 *  5) what a listing like this leaves out (training, cache, batching)
 * exercises (meta): totals of real models from their configs; the 12 L d^2 estimate; compute from 6 N. Ours are different: a changed config
 * of the listing, an untied head, and the number of unmasked attention weights.
 * Own listing, written from scratch for this course (forward pass only, plus a short generate loop). It was run with Python 3.12.3 and
 * numpy 2.5.5: random weights give 22048 parameters and logits of shape (6, 44); with the trained weights loaded into the same arrays
 * it reproduces the course model's logits (src/modules/learn/lib/micro.ts) to about 1e-6. Smiley's training and backward pass are dropped.
 */

const BT = "`";

const WEIGHTS = String.raw`import numpy as np

V, D, L, H, F = 44, 32, 2, 4, 64      # vocabulary, width, layers, heads, MLP width
HD = D // H                           # width of one head: 8
rng = np.random.default_rng(0)

def matrix(rows, cols):               # random weights, spread 1/sqrt(rows)
    return rng.normal(0.0, 1.0 / np.sqrt(rows), (rows, cols))

emb = rng.normal(0.0, 0.02, (V, D))   # token embedding; also the output matrix
blocks = [
    dict(norm1=np.ones(D), wq=matrix(D, D), wk=matrix(D, D), wv=matrix(D, D), wo=matrix(D, D),
         norm2=np.ones(D), w_gate=matrix(D, F), w_up=matrix(D, F), w_down=matrix(F, D))
    for _ in range(L)
]
final_norm = np.ones(D)`;

const FORWARD = String.raw`def rmsnorm(x, gain):
    scale = 1.0 / np.sqrt(np.mean(x ** 2, axis=-1, keepdims=True) + 1e-5)
    return x * scale * gain

def rotate(x, pos):                   # x: (heads, tokens, HD); turn pair j by pos * 10000^(-2j/HD)
    half = HD // 2
    angle = pos[:, None] * 10000.0 ** (-np.arange(half) / half)
    c, s = np.cos(angle), np.sin(angle)
    a, b = x[..., :half], x[..., half:]
    return np.concatenate([a * c - b * s, a * s + b * c], axis=-1)

def softmax(logits):
    shifted = logits - np.max(logits, axis=-1, keepdims=True)   # the shift avoids overflow
    weights = np.exp(shifted)
    return weights / np.sum(weights, axis=-1, keepdims=True)

def forward(tokens):                  # tokens: a list of ids, returns (len, V) logits
    n = len(tokens)
    pos = np.arange(n)
    allowed = np.tril(np.ones((n, n), dtype=bool))      # a token sees itself and earlier ones
    x = emb[tokens]                                      # (n, D)
    for b in blocks:
        h = rmsnorm(x, b["norm1"])
        q, k, v = (h @ b[w] for w in ("wq", "wk", "wv"))
        q, k, v = (m.reshape(n, H, HD).transpose(1, 0, 2) for m in (q, k, v))
        q, k = rotate(q, pos), rotate(k, pos)
        raw = np.einsum("hid,hjd->hij", q, k) / np.sqrt(HD)   # one (n, n) grid of scores per head
        scores = np.where(allowed, raw, -np.inf)
        mixed = softmax(scores) @ v                      # (H, n, HD)
        x = x + mixed.transpose(1, 0, 2).reshape(n, D) @ b["wo"]
        h = rmsnorm(x, b["norm2"])
        gate = h @ b["w_gate"]
        x = x + (gate / (1 + np.exp(-gate)) * (h @ b["w_up"])) @ b["w_down"]
    return rmsnorm(x, final_norm) @ emb.T                # tied head`;

const RUN = String.raw`count = emb.size + final_norm.size + sum(w.size for b in blocks for w in b.values())
logits = forward([3, 1, 23, 24, 25, 2])
print("parameters:", count)
print("logits shape:", logits.shape)

def generate(tokens, steps, temperature=1.0):
    tokens = list(tokens)
    for _ in range(steps):
        p = softmax(forward(tokens)[-1] / temperature)   # the last row predicts the next token
        tokens.append(int(rng.choice(V, p=p)))
    return tokens

print(generate([3, 1, 23], 5))`;

const lesson: Lesson = {
  id: "c12",
  track: "c",
  title: "A transformer from scratch, in code",
  blurb: "The whole model of this track as about fifty lines of numpy, with every parameter it holds counted.",
  keywords: ["transformer", "numpy", "implementation", "parameter count", "forward pass", "RoPE", "RMSNorm", "tied embeddings"],
  terms: [],
  prereq: ["c11", "c8"],
  goals: [
    "Read a complete decoder-only transformer written in plain numpy and say what each line does.",
    "Count its parameters from the shapes of its weights and reach 22,048 for the course's small model.",
    "Predict how the count changes when the width, the depth or the head is changed.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Track C took the transformer apart one part at a time. This lesson reassembles it as code. What follows is the forward pass of the course's small model, written as plainly as possible: no framework, no classes, only numpy. It uses the same recipe as the real models of the last lesson: [[rmsnorm|RMSNorm]] before each sub-layer, [[attention|attention]] with [[rope|rotary positions]], a gated [[mlp|MLP]] ([[swiglu|SwiGLU]]) and an output head tied to the embedding. The sizes are the course model's: vocabulary 44, width 32, 2 layers, 4 heads, MLP width 64.

Because the weights here are random, it predicts nonsense. What it proves is the *shape* of the computation. The matrices are stored with one row per input, as in the course's own model, so loading the trained weights into the same arrays gives back that model's logits, up to rounding.`,
    },
    { kind: "h", id: "the-weights", text: "The weights" },
    { kind: "p", md: "```python\n" + WEIGHTS + "\n```" },
    {
      kind: "p",
      md: String.raw`Every number the model learns sits in one of these arrays. ${BT}emb${BT} has a row for each of the 44 words, ${BT}blocks${BT} holds the two layers, and ${BT}final_norm${BT} is the last gain. Each matrix is created with shape (inputs, outputs), so the model multiplies by it as ${BT}x @ W${BT}. The initial values of the matrices are random with a spread of $1/\sqrt{\text{inputs}}$, which keeps the sizes of the signals steady (lesson [a8](/learn/a8)). The gains start at 1, so at first RMSNorm only rescales.

Notice what is missing: there is no array for the output head, and no array for positions. Rotary positions rotate queries and keys by an angle computed from the position, so they need no weights, and the head will reuse ${BT}emb${BT}.`,
    },
    { kind: "h", id: "the-forward-pass", text: "The forward pass" },
    { kind: "p", md: "```python\n" + FORWARD + "\n```" },
    {
      kind: "p",
      md: String.raw`Read ${BT}forward${BT} from the top. The list of token ids becomes a matrix of embeddings, one row per token. Then each block does two things, and each ends with an addition to ${BT}x${BT}, which is the [[residual-stream|residual stream]].

**Attention.** The normalised rows are multiplied by ${BT}wq${BT}, ${BT}wk${BT} and ${BT}wv${BT}, then each result is cut into 4 heads of width 8. Only queries and keys are rotated, by ${BT}rotate${BT}, which turns the pair of numbers ${BT}j${BT} and ${BT}j + 4${BT} of each head by an angle that grows with the position. The scores are the dot products of queries and keys, divided by $\sqrt{8}$ (the ${BT}einsum${BT} call gives one grid of them per head). Then ${BT}np.where(allowed, ..., -np.inf)${BT} applies the [[causal-mask|causal mask]]: a token may look at itself and earlier ones, and everything else gets minus infinity, which the softmax turns into an exact zero. The softmax weights mix the values, the heads are joined back into width 32, and ${BT}wo${BT} projects the result before it is added to ${BT}x${BT}.

**MLP.** The rows are normalised again, and two matrices of width 64 are applied. ${BT}gate / (1 + np.exp(-gate))${BT} is the SiLU function. It is multiplied elementwise by the ${BT}w_up${BT} branch, and ${BT}w_down${BT} brings the result back to width 32 before it is added to ${BT}x${BT}.

At the end the final norm is applied and the result is multiplied by ${BT}emb.T${BT}: the same matrix as at the start, read the other way. The output has one row per input token and 44 columns, one logit per word. The last row is the prediction for the next word, and every earlier row is the prediction made by the same pass after seeing only the tokens up to that point. That is why the causal mask matters: without it row 3 could look at token 4 and the prediction would be trivial.`,
    },
    { kind: "p", md: "```python\n" + RUN + "\n```" },
    {
      kind: "p",
      md: String.raw`Run as written with Python 3.12.3 and numpy 2.5.5, the first two lines print:

${"```"}text
parameters: 22048
logits shape: (6, 44)
${"```"}

and the last line prints eight token ids, which with random weights are just noise. ${BT}generate${BT} is the loop from lesson [c9](/learn/c9): take the final row, divide it by the temperature, softmax, draw one token, append it and go round again. Notice that every step runs the whole sequence from scratch. Real systems keep the keys and values of earlier tokens in a cache, so that each step only processes the new one.`,
    },
    { kind: "h", id: "counting-every-parameter", text: "Counting every parameter" },
    {
      kind: "p",
      md: String.raw`The count is a sum of products, one for each array in the first listing. Here is each line for the course's configuration ($V = 44$, $D = 32$, $L = 2$, $F = 64$):

| array | shape | per layer | layers | total |
|---|---|---|---|---|
| ${BT}emb${BT} | $44 \times 32$ | 1,408 | 1 | 1,408 |
| ${BT}norm1${BT} | 32 | 32 | 2 | 64 |
| ${BT}wq${BT} | $32 \times 32$ | 1,024 | 2 | 2,048 |
| ${BT}wk${BT} | $32 \times 32$ | 1,024 | 2 | 2,048 |
| ${BT}wv${BT} | $32 \times 32$ | 1,024 | 2 | 2,048 |
| ${BT}wo${BT} | $32 \times 32$ | 1,024 | 2 | 2,048 |
| ${BT}norm2${BT} | 32 | 32 | 2 | 64 |
| ${BT}w_gate${BT} | $32 \times 64$ | 2,048 | 2 | 4,096 |
| ${BT}w_up${BT} | $32 \times 64$ | 2,048 | 2 | 4,096 |
| ${BT}w_down${BT} | $64 \times 32$ | 2,048 | 2 | 4,096 |
| ${BT}final_norm${BT} | 32 | 32 | 1 | 32 |
| head (${BT}emb.T${BT}) | none | 0 | 1 | 0 |

Adding the last column gives $1{,}408 + 64 + 8{,}192 + 64 + 12{,}288 + 32 = 22{,}048$, the number the listing prints. One layer alone is $2 \cdot 32 + 4 \cdot 32^2 + 3 \cdot 32 \cdot 64 = 10{,}304$. As a formula:

$$N = V D + L\,\big(4 D^2 + 3 D F + 2 D\big) + D$$

which is the formula of the last lesson for the case where every query head has its own key/value head, with the head tied. The figure below counts the same lines. Its rows group the arrays like the table: the three MLP matrices form one line, the two gains per layer another, and the head line is zero because the head is tied.`,
    },
    { kind: "figure", id: "c12-count" },
    {
      kind: "p",
      md: String.raw`Two consequences are worth seeing. Changing the number of heads from 4 to 8 changes nothing in the count, because the heads divide the width and do not add to it: ${BT}wq${BT} is still $32 \times 32$. Untying the head, so that it gets its own $32 \times 44$ matrix, would add $1{,}408$ parameters. The count tells you what the model stores. It says nothing about how much work a forward pass costs, since the attention scores have no weights at all.`,
    },
    { kind: "h", id: "what-the-listing-leaves-out", text: "What this listing leaves out" },
    {
      kind: "p",
      md: String.raw`The listing computes one thing, the forward pass. Training needs the backward pass and an optimiser, which the course's own trainer has; it ran 6000 steps to produce the trained weights. A serving system adds a [[kv-cache|cache]], batching and faster arithmetic. The course model was trained on sequences up to 32 tokens, and the listing does not stop you from feeding it more. None of that changes the structure you have just read, and that structure is the same one that sits under models a million times larger.`,
    },
  ],
  takeaways: [
    "A decoder-only transformer's forward pass is short: embed, then for each layer an attention step and an MLP step that each add to the residual stream, then a final norm and a tied head.",
    "Each parameter lives in an array whose shape fixes its count, so the total is a sum of products.",
    "For the course's configuration the sum is $44 \\cdot 32 + 2(4 \\cdot 32^2 + 3 \\cdot 32 \\cdot 64 + 2 \\cdot 32) + 32 = 22{,}048$.",
    "The number of heads divides the width and does not change the count; untying the head adds $V \\times D$.",
    "The causal mask, set to minus infinity before the softmax, is what lets every row of logits be a prediction made without looking ahead.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "In the listing the number of heads changes from 4 to 8, with everything else fixed. What happens to the parameter count?",
      options: [
        {
          md: "It stays the same",
          correct: true,
          why: "The heads are slices of the width: the matrices are still $32 \\times 32$ and each head is simply narrower, 4 wide instead of 8. Only the shapes the activations are reshaped into change.",
        },
        {
          md: "It doubles, since there are twice as many heads",
          why: "Each head would double the count only if every head had its own full-size matrices. Here they share the width of 32 between them.",
        },
        {
          md: "It halves, since each head is half as wide",
          why: "Heads that are narrower are also more numerous, and the matrices, which hold the parameters, keep their size.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "Why does the table show no parameters for the output head?",
      options: [
        {
          md: "The head is `emb.T`: the embedding matrix used backwards, already counted once",
          correct: true,
          why: "The final vector is multiplied by the transpose of the embedding, so the same 1,408 numbers serve at both ends of the model.",
        },
        {
          md: "Rotary positions replace the head",
          why: "Rotary positions affect queries and keys inside attention. The output head is a separate step at the end.",
        },
        {
          md: "The last block's `w_down` already produces the logits",
          why: "`w_down` returns to width 32, not 44. Turning width 32 into 44 scores needs the embedding matrix.",
        },
      ],
    },
    {
      id: "q3",
      prompt: "What does the line `np.where(allowed, scores, -np.inf)` achieve?",
      options: [
        {
          md: "A token's scores for later tokens become minus infinity, so after the softmax they get weight exactly 0",
          correct: true,
          why: "This is the causal mask. $e^{-\\infty} = 0$, so the later tokens add nothing to the weighted mix and cannot leak into earlier predictions.",
        },
        {
          md: "The scores of earlier tokens are removed so only the current token is used",
          why: "The lower triangle, which holds the current and earlier tokens, is exactly what is kept.",
        },
        {
          md: "It scales every score so that the softmax cannot overflow",
          why: "Subtracting the maximum, inside `softmax`, is the step that does that. The mask is about which tokens are visible.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`Change the first config line of the listing to ${BT}D, L, H, F = 64, 4, 8, 128${BT} (the vocabulary stays 44, tied head). What does it print for the parameter count?`,
      answer: { type: "number", value: 167232, tol: 0, abs: 0.5, unit: "parameters" },
      hint: String.raw`One layer is $2D + 4D^2 + 3DF$. Multiply by $L$, then add $V D$ and the final $D$.`,
      solution: String.raw`One layer: $2 \cdot 64 + 4 \cdot 64^2 + 3 \cdot 64 \cdot 128 = 128 + 16{,}384 + 24{,}576 = 41{,}088$. Four layers give $164{,}352$. The embedding is $44 \cdot 64 = 2{,}816$ and the final gain is $64$, so the total is $167{,}232$. The eight heads do not enter the count.`,
    },
    {
      id: "e2",
      prompt: String.raw`Give the head its own matrix instead of reusing ${BT}emb${BT}, with the course's original configuration. How many parameters does the model have then?`,
      answer: { type: "number", value: 23456, tol: 0, abs: 0.5, unit: "parameters" },
      hint: String.raw`The new head maps width 32 to 44 scores.`,
      solution: String.raw`The head matrix is $32 \times 44 = 1{,}408$, so the total becomes $22{,}048 + 1{,}408 = 23{,}456$. Of the $23{,}456$, the embedding and the head together are $2{,}816$.`,
    },
    {
      id: "e3",
      prompt: String.raw`The listing is called with a sequence of 10 tokens. In one layer, how many attention weights per head can be nonzero, summed over all 4 heads (the weights the causal mask leaves in place)?`,
      answer: { type: "number", value: 220, tol: 0, abs: 0.5, unit: "weights" },
      hint: "Token $t$ (counting from 1) may look at $t$ positions: itself and everything before it.",
      solution: String.raw`Per head it is $1 + 2 + \dots + 10 = 55$ weights, the lower triangle of a $10 \times 10$ grid including the diagonal. With 4 heads that is $4 \times 55 = 220$ out of $4 \times 100 = 400$ entries. The other 180 are the masked ones.`,
    },
  ],
  readings: [
    {
      title: "Attention is all you need",
      authors: "Vaswani, Shazeer, Parmar, Uszkoreit, Jones, Gomez, Kaiser, Polosukhin",
      year: 2017,
      url: "https://arxiv.org/abs/1706.03762",
      why: "The original transformer: attention, residual connections and the stacked blocks this listing reproduces in a modern form.",
    },
    {
      title: "RoFormer: enhanced transformer with rotary position embedding",
      authors: "Su, Lu, Pan, Murtadha, Wen, Liu",
      year: 2021,
      url: "https://arxiv.org/abs/2104.09864",
      why: "The rotary position embedding used by the `rotate` function.",
    },
    {
      title: "Root mean square layer normalization",
      authors: "Zhang, Sennrich",
      year: 2019,
      url: "https://arxiv.org/abs/1910.07467",
      why: "RMSNorm, the normalisation of the listing: rescale by the root mean square, with no mean to subtract.",
    },
    {
      title: "GLU variants improve transformer",
      authors: "Shazeer",
      year: 2020,
      url: "https://arxiv.org/abs/2002.05202",
      why: "The gated MLP with a SiLU gate, the form the listing uses.",
    },
  ],
  source: { smileyId: "c12", files: ["tutorlessons-x.js"], mode: "adapted" },
};

export default lesson;
