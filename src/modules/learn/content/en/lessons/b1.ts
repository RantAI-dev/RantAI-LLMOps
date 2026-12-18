import type { Lesson } from "@/modules/learn/types";

/*
 * source: smiley b1; files: tutorlessons.js (body, quiz), tutorlessons-meta1.js (goals, takeaways, exercises, checks, readings)
 * concepts, in order:
 *  1) track A worked on numbers; text is not numbers, so a tokenizer cuts text into pieces and looks each up in a fixed list; the
 *     model's whole experience of language is the resulting sequence of indices
 *  2) figure b1-split: characters, words, learned sub-words for the same text
 *  3) heading, why sub-words won: characters force spelling to be learned first and make sequences about five times longer; words
 *     give a fixed list that cannot cover a new name, a typo or another language; sub-words are short for common text and fall back
 *     to smaller pieces, down to single bytes, for everything else
 *  4) figure b1-merge; merges are learned by counting, not designed: frequent pairs become tokens; English gives endings and whole
 *     frequent words, code gives indentation and bracket pairs
 *  5) heading, build it: a byte-level BPE trainer starts from 256 byte values so any string can be encoded, reserves a special token
 *     that is never merged, cuts text into chunks with a regular expression (pre-tokenisation) so that no merge spans a word, then
 *     repeats: count adjacent pairs, merge the most frequent, until the vocabulary is full or nothing is left; real tokenizers do
 *     this on billions of bytes, stop at 32,000 to 260,000 entries, reach about four bytes per token on English
 *  6) figure b1-encode: encode a word by applying merges in learned order
 *  7) note: token counts are strange ("the" is one, a rare surname several, a run of spaces several); tokens per second is in this
 *     unit and the same sentence is a different number of tokens in another vocabulary
 *  8) warning: the wrong tokenizer or chat template produces fluent nonsense, not an error
 * exercises (meta): 15 most frequent pair count, 36 symbols after the first merge, 50,000 merges for GPT-2's 50,257 vocabulary
 * Facts: GPT-2 vocabulary of 50,257 = 256 bytes + 1 special token + 50,000 merges (Radford et al. 2019); 32,000 to 260,000 and about
 * four bytes per token are Smiley's round figures, kept as "tens of thousands to a quarter of a million" and "roughly four".
 * The listing is our own pure-Python trainer on the toy corpus of the exercises; it was run (Python 3.12) and the lesson quotes
 * its output. Smiley product references (Explore Metadata tab, tokens per second of the app) are replaced by the Playground.
 */
const LISTING = [
  "from collections import Counter",
  "",
  'freq = {"hat": 5, "cat": 4, "cats": 3, "that": 2, "chat": 1}',
  "words = {w: list(w) for w in freq}          # every word starts as single characters",
  "",
  "",
  "def count_pairs():",
  "    pairs = Counter()",
  "    for w, pieces in words.items():",
  "        for left, right in zip(pieces, pieces[1:]):",
  "            pairs[(left, right)] += freq[w]",
  "    return pairs",
  "",
  "",
  "def apply_merge(pair):",
  "    glued = pair[0] + pair[1]",
  "    for w, pieces in words.items():",
  "        out, i = [], 0",
  "        while i < len(pieces):",
  "            if i + 1 < len(pieces) and (pieces[i], pieces[i + 1]) == pair:",
  "                out.append(glued)",
  "                i += 2",
  "            else:",
  "                out.append(pieces[i])",
  "                i += 1",
  "        words[w] = out",
  "",
  "",
  "def length():",
  "    return sum(len(p) * freq[w] for w, p in words.items())",
  "",
  "",
  'print("start:", length(), "symbols")',
  "for step in range(1, 4):",
  "    pairs = count_pairs()",
  "    best, n = pairs.most_common(1)[0]",
  "    apply_merge(best)",
  '    print(f"merge {step}: {best[0]} + {best[1]} -> {best[0] + best[1]}  (seen {n} times)  length now {length()}")',
  'print(words["chat"])',
].join("\n");

const OUTPUT = [
  "start: 51 symbols",
  "merge 1: a + t -> at  (seen 15 times)  length now 36",
  "merge 2: h + at -> hat  (seen 8 times)  length now 28",
  "merge 3: c + at -> cat  (seen 7 times)  length now 21",
  "['c', 'hat']",
].join("\n");

const lesson: Lesson = {
  id: "b1",
  track: "b",
  title: "Tokens: cutting text into pieces",
  blurb: "A model never reads letters or words. What it reads is a string of whole numbers, and the numbers it gets are set by a vocabulary frozen before training began.",
  keywords: ["token", "tokenizer", "bpe", "byte pair encoding", "vocabulary", "subword", "merge", "compression"],
  terms: ["token", "vocabulary"],
  prereq: ["a1"],
  goals: [
    "Carry out one byte-pair-encoding merge by hand: count the adjacent pairs and glue the most frequent one.",
    "Work out how much a merge shortens an encoded corpus.",
    "Connect the size of a vocabulary to its base alphabet and the number of merges it learned.",
    "Explain why a count of tokens, or tokens per second, cannot be compared between two models.",
  ],
  body: [
    {
      kind: "p",
      md: String.raw`Track A computed with numbers, but a sentence is made of letters. A step has to come before the model: a [[token|tokenizer]] chops the text into chunks and finds each chunk's position in a list that never changes. After that point all the model ever gets of language is a run of those positions.`,
    },
    { kind: "figure", id: "b1-split" },
    { kind: "h", id: "why-sub-words-won", text: "Why sub-words won" },
    {
      kind: "p",
      md: String.raw`Single characters make the model learn spelling first, and every text becomes several times longer. Whole words give a list that is never finished: a fresh name, a misspelling or a foreign alphabet simply has no entry. Sub-words are the middle road. Frequent text stays short, while an unusual string is assembled from smaller parts, at worst from single bytes.`,
    },
    { kind: "figure", id: "b1-merge" },
    {
      kind: "p",
      md: String.raw`Nobody designs those pieces by hand. Counting finds them: a pair that keeps turning up side by side becomes one piece, and a pair that rarely does stays split. On English the outcome is common endings and whole everyday words, and on program code it is runs of indentation and bracket pairs.`,
    },
    { kind: "h", id: "build-it-a-bpe-trainer", text: "Build it: a byte-pair trainer" },
    {
      kind: "p",
      md: String.raw`The whole method fits in a few lines. Cut every word into its smallest symbols. Count each neighbouring pair, adding in how often its word occurs. Fuse the winning pair into a new symbol wherever it appears, then go round again. Production tokenizers begin with the 256 possible bytes, which guarantees an encoding for any string whatsoever, reserve a few special tokens that never take part in merging, and pre-split the text into word-sized chunks so that no merge spans a boundary. In the figures a space is written ␣ and stays attached to the front of the word that follows it, so that a piece such as ␣the can only start a word. The listing here keeps only the counting and the fusing, applied to the little corpus used in this lesson's exercises: *chat* once, *that* twice, *cats* three times, *cat* four times and *hat* five times.`,
    },
    { kind: "p", md: "```python\n" + LISTING + "\n```" },
    {
      kind: "p",
      md: "It was run as written, with Python 3.12, and printed:\n\n```text\n" + OUTPUT + "\n```\n\nThe pair $a\\,t$ occurs once in each of the five words, so $4+3+5+2+1 = 15$ times, and its merge shortens the corpus from 51 symbols to 36. After three merges *chat* is already down to two pieces, a lone *c* and the whole word *hat*. A real trainer repeats this over billions of bytes and halts at a target vocabulary size (or sooner, if no pair is left to merge), typically from a few tens of thousands up to a couple of hundred thousand entries. On everyday English that comes to something like four bytes of text per token.",
    },
    { kind: "figure", id: "b1-encode" },
    {
      kind: "callout",
      tone: "note",
      title: "This is why token counts look odd",
      md: String.raw`A very common word is one token, a rare surname may take four, and a long stretch of spaces in badly formatted code can take several. Speeds quoted in tokens per second use this unit, and one sentence turns into a different number of tokens under each model's vocabulary. Under each reply the Playground shows the request's total token count, prompt and reply together, and the reply's tokens per second; both are counted with the vocabulary of the model that answered.`,
    },
    {
      kind: "callout",
      tone: "warn",
      title: "A wrong tokenizer fails quietly",
      md: String.raw`Give a model a mismatched tokenizer, or a mismatched chat template, and nothing crashes. You get smooth, confident, mediocre text instead, a frequent reason why a local model looks weaker than it really is.`,
    },
  ],
  takeaways: [
    "A model sees integers: a tokenizer splits text into chunks and turns each chunk into its index in a fixed vocabulary.",
    "Sub-words keep frequent text short, yet any string can still be assembled from smaller parts, down to single bytes.",
    "The pieces come from counting: the commonest neighbouring pair is fused into a new token, again and again.",
    "Change the vocabulary and the very same sentence changes length.",
    "A mismatched tokenizer or chat template yields plausible nonsense with no error.",
  ],
  checks: [
    {
      id: "q1",
      prompt: "A sub-word tokenizer meets a word absent from its training text. Why does it cope when a word-level one would fail?",
      options: [
        {
          md: "Any string can be built out of smaller parts, right down to single bytes",
          correct: true,
          why: "Alongside the fused pairs the vocabulary holds the smallest symbols, so every possible input gets some encoding, occasionally a long one.",
        },
        {
          md: "It replaces the unknown word with the closest word in its vocabulary",
          why: "Nothing is guessed. The learned merges are tried in their order and the process stops once none of them fits.",
        },
        {
          md: "The model is asked to spell the word letter by letter",
          why: "The tokenizer has already finished before the model sees anything.",
        },
      ],
    },
    {
      id: "q2",
      prompt: "One model writes a paragraph at 30 tokens per second and another writes the same paragraph at 25. Which one is done first?",
      options: [
        {
          md: "You cannot say without knowing how many tokens each model needs for that paragraph",
          correct: true,
          why: "A token stands for a different amount of text in each vocabulary. Suppose the slower model needs a sixth fewer tokens for this paragraph, which is 5/6 as many. Then they deliver words at exactly the same rate.",
        },
        {
          md: "The first, since 30 beats 25",
          why: "That is true only when both split the text into equally many pieces, and two different vocabularies seldom do.",
        },
        {
          md: "The second, because fewer tokens per second means larger tokens",
          why: "A rate in tokens per second reveals nothing about token size. You need the token count of the same text.",
        },
      ],
    },
  ],
  exercises: [
    {
      id: "e1",
      prompt: String.raw`A toy corpus holds *hat* ×5, *cat* ×4, *cats* ×3, *that* ×2 and *chat* ×1, each cut into characters. Count neighbouring pairs within the words, weighting each by its word's frequency. How often does the most frequent pair occur?`,
      answer: { type: "number", value: 15, tol: 0, abs: 0.5, unit: "occurrences" },
      hint: "Write down the pairs of each word and give each of them that word's count. One pair shows up in all five words.",
      solution: String.raw`The pair *a t* is in every word, so it scores $4+3+5+2+1 = 15$. The others: *h a* has $5+2+1 = 8$, *c a* has $4+3 = 7$, *t s* has 3, *t h* has 2 and *c h* has 1. The first merge is therefore *a t* into *at*.`,
    },
    {
      id: "e2",
      prompt: String.raw`Without any merge, that corpus is 51 symbols in length. What is its length once the first merge has been applied in every word?`,
      answer: { type: "number", value: 36, tol: 0, abs: 0.5, unit: "symbols" },
      hint: "Wherever the merged pair occurs, two symbols collapse into one.",
      solution: String.raw`The corpus was $3\cdot4 + 4\cdot3 + 3\cdot5 + 4\cdot2 + 4\cdot1 = 51$ symbols. The merge applies 15 times and removes one symbol each time, which leaves $51 - 15 = 36$. *chat* is now *c h at*, three symbols.`,
    },
    {
      id: "e3",
      prompt: String.raw`GPT-2's byte-level vocabulary has 50,257 entries, consisting of 256 single bytes, a single special end marker and the remainder learned merges. How many merges were learned?`,
      answer: { type: "number", value: 50000, tol: 0, abs: 0.5, unit: "merges" },
      hint: "One merge means exactly one extra vocabulary entry.",
      solution: String.raw`$50{,}257 - 256 - 1 = 50{,}000$. The bytes ensure every input can be encoded, while the merges are what shorten frequent text.`,
    },
  ],
  readings: [
    {
      title: "Neural machine translation of rare words with subword units",
      authors: "Sennrich, Haddow, Birch",
      year: 2016,
      url: "https://arxiv.org/abs/1508.07909",
      why: "Where byte-pair encoding entered language modelling: build the vocabulary by repeatedly merging the commonest pair.",
    },
    {
      title: "Language models are unsupervised multitask learners",
      authors: "Radford, Wu, Child, Luan, Amodei, Sutskever",
      year: 2019,
      url: "https://cdn.openai.com/better-language-models/language_models_are_unsupervised_multitask_learners.pdf",
      why: "The GPT-2 paper, which applies the merging to bytes so that every input has an encoding.",
    },
    {
      title: "SentencePiece: a simple and language independent subword tokenizer and detokenizer",
      authors: "Kudo, Richardson",
      year: 2018,
      url: "https://arxiv.org/abs/1808.06226",
      why: "Tokenizing raw text without first splitting on spaces, the route many multilingual vocabularies take.",
    },
  ],
  tryIt: {
    text: "Each reply in the Playground reports the total tokens of the request, prompt plus reply, and the reply's tokens per second, counted in the vocabulary of the model that answered.",
    href: "/playground",
    label: "Open the Playground",
  },
  source: { smileyId: "b1", files: ["tutorlessons.js", "tutorlessons-meta1.js"], mode: "adapted" },
};

export default lesson;
