import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  buildLesson,
  ConvertError,
  convertMarkup,
  emitLessonFile,
  emitValue,
  evalExpressionText,
  evalNode,
  loadFile,
  mathSegments,
  parseSource,
  readFigure,
  slugify,
  type Call,
  type ConvertContext,
  type Env,
  type FigureInfo,
  type MarkupNotes,
} from "../../../scripts/learn/convert-lib.mts";

/**
 * The converter that turns the original course's lesson files into our lessons (scripts/learn/convert-smiley.mts). These
 * tests use small inline JavaScript snippets as fixtures; the original files are never read here.
 */

const termKey = (k: string) => (k === "induction" ? "induction-head" : k.replace(/_/g, "-"));
const notes = (): MarkupNotes => ({ tags: [], lessonLinks: [], termKeys: [] });

describe("the literal evaluator", () => {
  it("evaluates the arithmetic that exercise answers use", () => {
    expect(evalExpressionText("2 * 2048 * 4096 * 4096")).toBe(2 * 2048 * 4096 * 4096);
    expect(evalExpressionText("1 - Math.pow(1 - Math.pow(.7, 3), 2)")).toBeCloseTo(1 - Math.pow(1 - Math.pow(0.7, 3), 2), 12);
    expect(evalExpressionText("2 ** 10 / 4 + -3 % 2")).toBe(2 ** 10 / 4 + (-3 % 2));
    expect(evalExpressionText("Math.sqrt(16) + Math.log2(8) + Math.max(1, 5) * Math.PI")).toBeCloseTo(4 + 3 + 5 * Math.PI, 12);
    expect(evalExpressionText("(1 + 2) * 3")).toBe(9);
  });
  it("refuses everything outside the whitelist, and never runs it", () => {
    const g = globalThis as unknown as { __ran?: boolean };
    g.__ran = false;
    for (const bad of [
      "(globalThis.__ran = true)",
      "(() => { globalThis.__ran = true; return 1; })()",
      "require('fs')",
      "process.exit(1)",
      "Math.random()",
      "Math.floor.call(null, 1)",
      "eval('1')",
      "`a${1}`",
      "unknownName + 1",
      "'abc'.toUpperCase()",
      "new Date()",
      "1 < 2",
    ]) {
      expect(() => evalExpressionText(bad), bad).toThrow(ConvertError);
    }
    expect(g.__ran).toBe(false);
  });
  it("resolves constants defined in the same file, and string concatenation", () => {
    const lf = loadFile('const PY = { r1: "print(1)\\n" };\nconst x = "a" + PY.r1 + "b";', "t.js");
    const e = lf.env.consts.get("x")!;
    expect(evalNode(lf.env, e)).toBe("aprint(1)\nb");
  });
  it("reports the line of what it cannot read", () => {
    const sf = parseSource('\n\nconst a = { f() { return 1; } };\n', "t.js");
    const env: Env = { file: "t.js", sf, consts: new Map(), cache: new Map(), busy: new Set() };
    const decl = (sf.statements[0] as ts.VariableStatement).declarationList.declarations[0];
    try {
      evalNode(env, decl.initializer!);
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(ConvertError);
      expect((e as ConvertError).line).toBe(3);
    }
  });
});

describe("markup mapping", () => {
  it("turns lesson links, HTML marks and term keys into our Markdown", () => {
    const n = notes();
    const out = convertMarkup("See [[lesson:d7|lesson D7]] and [[lesson:c3#the-mask|the mask]]; <code>x</code>, <b>bold</b>, <i>it</i>, [[induction|induction heads]], [[policy_rl|policy]].", { termKey }, n);
    expect(out).toBe("See [lesson D7](/learn/d7) and [the mask](/learn/c3#the-mask); `x`, **bold**, *it*, [[induction-head|induction heads]], [[policy-rl|policy]].");
    expect(n.lessonLinks).toEqual(["d7", "c3"]);
    expect(n.termKeys).toEqual(["induction", "policy_rl"]);
  });
  it("leaves maths and code exactly as they are", () => {
    const md = "Keep $a<b>c$ and $$\\frac{<i>x</i>}{2}$$ and `<b>` and\n```js\nif (a<b) <code>x</code>\n```\nbut <code>y</code> changes.";
    const out = convertMarkup(md, { termKey });
    expect(out).toContain("$a<b>c$");
    expect(out).toContain("$$\\frac{<i>x</i>}{2}$$");
    expect(out).toContain("`<b>`");
    expect(out).toContain("if (a<b) <code>x</code>");
    expect(out).toContain("but `y` changes.");
  });
  it("reports tags it does not know and leaves them", () => {
    const n = notes();
    const out = convertMarkup("H<sub>2</sub>O and <kbd>Esc</kbd>", { termKey }, n);
    expect(out).toBe("H<sub>2</sub>O and <kbd>Esc</kbd>");
    expect(n.tags).toEqual(["<sub>", "</sub>", "<kbd>", "</kbd>"]);
  });
  it("finds the formulas of a text the way the integrity test does", () => {
    expect(mathSegments("a $x$ b $$y$$ c ```$z$``` d").map((m) => m.tex)).toEqual(["y", "x"]);
  });
  it("makes heading anchors", () => {
    expect(slugify("What changes at scale, and what does not")).toBe("what-changes-at-scale-and-what-does-not");
    expect(slugify("  ε-greedy & UCB  ")).toBe("greedy-ucb");
  });
});

const SOURCE = `
(() => {
  const PY = { d1: "x = 1\\n" };
  const figA = {
    id: "d1-train", title: "Train it", kind: "canvas", caption: "A **loss** curve with $x^2$.",
    note: "A note.",
    controls: [
      { type: "button", key: "train", label: "Train", onClick: s => { s.run = true; } },
      { type: "range", key: "lr", label: "learning rate", min: .001, max: .02, step: .001, value: .008, format: v => v.toFixed(3) },
    ],
    build(api) { return 1; },
  };
  Tutor.register({
    id: "d1", track: "d", title: "Pretraining", mins: 9,
    blurb: "Where weights come from.",
    terms: ["parameter", "policy_rl"],
    keywords: "pretraining loss  corpus",
    prereq: ["a5", "e3"],
    stanford: [{ course: "X", lec: "Y" }],
    goals: ["Estimate $6ND$."],
    body: [
      "First paragraph with [[lesson:d2|lesson D2]].",
      { fig: figA },
      { h: "A heading" },
      { h: "A heading" },
      { note: "A note block." },
      { aside: "An aside." },
      { warn: "A warning." },
      "\`\`\`python\\n" + PY.d1 + "\`\`\`",
    ],
    takeaways: ["One."],
    exercises: [
      { q: "Compute.", answer: 2 * 3, tol: .01, unit: "x", hint: "h", solution: "s" },
      { q: "Exact.", answer: 7, tol: 0, hint: "h", solution: "s" },
      { q: "Words.", answer: ["Yes", "yes please"], hint: "h", solution: "s" },
    ],
    quiz: { q: "Quiz?", options: [{ label: "A", right: true, why: "w" }, { label: "B", why: "w" }, { label: "C", why: "w" }] },
    checks: [{ q: "Check?", options: [{ label: "A", why: "w" }, { label: "B", right: true, why: "w" }, { label: "C", why: "w" }] }],
    readings: [{ title: "Paper", who: "Someone", year: 2020, url: "https://example.org", why: "Because." }, { title: "Book", who: "Other", year: 1999, why: "Also." }],
    unlocks: { text: "gone" },
  });
})();
`;
const META = `
(() => {
  const A = Tutor.augment;
  A("d1", { takeaways: ["Two."], checks: [{ q: "Extra?", options: [{ label: "A", right: true, why: "w" }, { label: "B", why: "w" }, { label: "C", why: "w" }] }] });
  Tutor.terms({ mdp: { term: "MDP", short: "States and actions.", body: "long", see: [], tab: "course" } });
})();
`;

function convertFixture() {
  const main = loadFile(SOURCE, "main.js");
  const meta = loadFile(META, "meta.js");
  const reg = main.calls.find((c) => c.kind === "register")!;
  const aug = meta.calls.filter((c) => c.kind === "augment");
  const figures = new Map<string, FigureInfo>();
  for (const [name, init] of main.env.consts) {
    if (ts.isObjectLiteralExpression(init)) {
      const f = readFigure(main.env, name, init);
      if (f) figures.set(name, f);
    }
  }
  const files = new Map<Call, Env>([[reg, main.env], ...aug.map((a) => [a, meta.env] as [Call, Env])]);
  const n = notes();
  const ctx: ConvertContext = { termKey, figures, notes: n, files: [], order: ["a5", "d1", "d2", "e3"] };
  const out = buildLesson({ register: reg, augments: aug }, (c) => files.get(c)!, ctx, (c) => (c === reg ? "main.js" : "meta.js"));
  return { ...out, notes: n, figures, meta };
}

describe("lesson conversion", () => {
  const { lesson, unknownKeys, notes: n, figures, meta } = convertFixture();

  it("maps the body blocks, figure captions and heading anchors", () => {
    expect(lesson.body.map((b) => b.kind)).toEqual(["p", "figure", "h", "h", "callout", "callout", "callout", "p"]);
    expect(lesson.body[0]).toEqual({ kind: "p", md: "First paragraph with [lesson D2](/learn/d2)." });
    expect(lesson.body[1]).toEqual({ kind: "figure", id: "d1-train", caption: "A **loss** curve with $x^2$." });
    expect(lesson.body.filter((b) => b.kind === "h").map((b) => (b as { id: string }).id)).toEqual(["a-heading", "a-heading-2"]);
    expect(lesson.body.filter((b) => b.kind === "callout").map((b) => (b as { tone: string }).tone)).toEqual(["note", "aside", "warn"]);
    expect(lesson.body[7]).toEqual({ kind: "p", md: "```python\nx = 1\n```" });
    expect(n.lessonLinks).toEqual(["d2"]);
  });
  it("merges the augment, numbers the questions (quiz first) and maps options", () => {
    expect(lesson.checks.map((q) => q.id)).toEqual(["q1", "q2", "q3"]);
    expect(lesson.checks.map((q) => q.prompt)).toEqual(["Quiz?", "Check?", "Extra?"]);
    expect(lesson.checks[1].options.map((o) => o.correct)).toEqual([undefined, true, undefined]);
    expect(lesson.takeaways).toEqual(["Two."]); // the augment's field replaces the register's
    expect(lesson.source).toEqual({ smileyId: "d1", files: ["main.js", "meta.js"], mode: "verbatim" });
  });
  it("maps exercises: arithmetic answers, exact answers get slack, text answers", () => {
    expect(lesson.exercises[0].answer).toEqual({ type: "number", value: 6, tol: 0.01, unit: "x" });
    expect(lesson.exercises[1].answer).toEqual({ type: "number", value: 7, tol: 0, abs: 1e-9 });
    expect(lesson.exercises[2].answer).toEqual({ type: "text", accept: ["Yes", "yes please"] });
    expect(lesson.exercises.map((e) => e.id)).toEqual(["e1", "e2", "e3"]);
    expect(lesson.edits?.some((e) => e.includes("e2: tol 0"))).toBe(true);
  });
  it("maps fields, drops what we do not keep, and drops prerequisites that come later", () => {
    expect(lesson.keywords).toEqual(["pretraining", "loss", "corpus"]);
    expect(lesson.terms).toEqual(["parameter", "policy-rl"]);
    expect(lesson.prereq).toEqual(["a5"]);
    expect(lesson.edits?.some((e) => e.includes("prerequisite e3 dropped"))).toBe(true);
    expect(lesson.readings[0]).toEqual({ title: "Paper", authors: "Someone", year: 2020, url: "https://example.org", why: "Because." });
    expect(lesson.readings[1].url).toBeUndefined();
    expect(unknownKeys).toEqual([]);
    expect(Object.keys(lesson)).not.toContain("unlocks");
  });
  it("reads a figure's string properties and control labels without running its functions", () => {
    const f = figures.get("figA")!;
    expect(f).toMatchObject({ figureId: "d1-train", title: "Train it", note: "A note." });
    expect(f.controls.map((c) => c.label)).toEqual(["Train", "learning rate"]);
    expect(f.controls[1]).toMatchObject({ min: 0.001, max: 0.02, step: 0.001, value: 0.008 });
  });
  it("collects glossary terms with their short text", () => {
    const t = meta.calls.find((c) => c.kind === "terms")!;
    expect(t.obj.properties).toHaveLength(1);
  });
  it("fails loudly on an answer it cannot compute, with a manual note instead of a silent value", () => {
    const lf = loadFile('Tutor.register({ id: "s1", track: "s", title: "T", blurb: "b", body: ["x"], exercises: [{ q: "q", answer: limits(F).max, hint: "h", solution: "s" }] });', "s.js");
    const reg = lf.calls[0];
    const out = buildLesson({ register: reg, augments: [] }, () => lf.env, { termKey, figures: new Map(), notes: notes(), files: [], order: [] }, () => "s.js");
    expect(Number.isNaN((out.lesson.exercises[0].answer as { value: number }).value)).toBe(true);
    expect(out.lesson.manual?.[0]).toContain("limits(F).max");
    expect(emitLessonFile(out.lesson, "s.js")).toContain("(manual, open) e1");
  });
  it("throws a located error for a body block it does not know", () => {
    const lf = loadFile('Tutor.register({ id: "s1", track: "s", title: "T", blurb: "b", body: [{ table: 1 }] });', "s.js");
    expect(() => buildLesson({ register: lf.calls[0], augments: [] }, () => lf.env, { termKey, figures: new Map(), notes: notes(), files: [], order: [] }, () => "s.js")).toThrow(/unknown body block/);
  });
});

describe("emitting TypeScript", () => {
  it("round-trips any value through the evaluator, including multi-line text with backticks, backslashes and ${", () => {
    const value = {
      a: "line one\nline two with `ticks`, \\sigma and ${not} a substitution",
      b: [1, 2.5, -3, 2.4e23],
      c: { d: true, "e-f": "x" },
      g: [],
      h: "plain",
    };
    const sf = parseSource(`(${emitValue(value)});`, "emit.js");
    const env: Env = { file: "emit.js", sf, consts: new Map(), cache: new Map(), busy: new Set() };
    const expr = (sf.statements[0] as ts.ExpressionStatement).expression;
    expect(evalNode(env, expr)).toEqual(value);
  });
  it("writes a lesson module that parses as TypeScript and names its source in a header", () => {
    const { lesson } = convertFixture();
    const text = emitLessonFile(lesson, "main.js (everything inline)");
    const sf = ts.createSourceFile("d1.ts", text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    const diagnostics = (sf as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics;
    expect(diagnostics).toHaveLength(0);
    expect(text).toContain("source: smiley d1; files: main.js (everything inline)");
    expect(text).toContain("EDITS:");
    expect(text).toContain('mode: "verbatim"');
    expect(text).toContain("export default lesson;");
  });
});
