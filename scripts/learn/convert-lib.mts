/**
 * Pure parts of the one-off converter that turns the original course's lesson files into our lesson modules
 * (docs/RENCANA-LEARN-2.md section 2.1). Nothing here executes the source it reads: the source text is parsed into a
 * syntax tree with the TypeScript compiler API and only a small whitelist of literal forms is evaluated by walking that
 * tree (strings, numbers, arrays, objects, `+ - * / ** %`, `Math.*`, and names of constants defined in the same file).
 * No `eval`, `Function`, `vm`, `require` or `import` of the source ever happens.
 *
 * Kept free of TypeScript-only runtime syntax (no enums, no parameter properties) so Node's strip-types mode can run it.
 */
import ts from "typescript";

// ---------------------------------------------------------------------------------------------------------------
// Errors and parsing
// ---------------------------------------------------------------------------------------------------------------

export class ConvertError extends Error {
  file: string;
  line: number;
  constructor(message: string, file: string, line: number) {
    super(`${file}:${line}: ${message}`);
    this.name = "ConvertError";
    this.file = file;
    this.line = line;
  }
}

/** Parses JavaScript text into a syntax tree. The text is never run. */
export function parseSource(text: string, fileName: string): ts.SourceFile {
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
}

export type Env = {
  file: string;
  sf: ts.SourceFile;
  /** Names of constants defined at the top level (or directly inside the file's wrapping function) to their initialisers. */
  consts: Map<string, ts.Expression>;
  cache: Map<string, unknown>;
  busy: Set<string>;
};

function lineOf(env: Env, node: ts.Node): number {
  return env.sf.getLineAndCharacterOfPosition(node.getStart(env.sf)).line + 1;
}

function fail(env: Env, node: ts.Node, message: string): never {
  throw new ConvertError(message, env.file, lineOf(env, node));
}

// ---------------------------------------------------------------------------------------------------------------
// The whitelisted evaluator
// ---------------------------------------------------------------------------------------------------------------

const MATH_FUNCS: Record<string, (...a: number[]) => number> = {
  pow: Math.pow,
  sqrt: Math.sqrt,
  log: Math.log,
  log2: Math.log2,
  log10: Math.log10,
  exp: Math.exp,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
};
const MATH_CONSTS: Record<string, number> = { PI: Math.PI, E: Math.E };

function propName(env: Env, p: ts.PropertyName): string {
  if (ts.isIdentifier(p) || ts.isStringLiteral(p) || ts.isNumericLiteral(p) || ts.isNoSubstitutionTemplateLiteral(p)) return p.text;
  return fail(env, p, "computed property name");
}

/** Evaluates a literal-only expression. Anything outside the whitelist is a `ConvertError` naming the location. */
export function evalNode(env: Env, n: ts.Node): unknown {
  if (ts.isParenthesizedExpression(n)) return evalNode(env, n.expression);
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isNumericLiteral(n)) return Number(n.text);
  if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (n.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isTemplateExpression(n)) return fail(env, n, "template literal with ${} substitutions");
  if (ts.isPrefixUnaryExpression(n)) {
    const v = evalNode(env, n.operand);
    if (typeof v !== "number") return fail(env, n, "unary operator on a non-number");
    if (n.operator === ts.SyntaxKind.MinusToken) return -v;
    if (n.operator === ts.SyntaxKind.PlusToken) return v;
    return fail(env, n, "unsupported unary operator");
  }
  if (ts.isBinaryExpression(n)) {
    const a = evalNode(env, n.left);
    const b = evalNode(env, n.right);
    const k = n.operatorToken.kind;
    if (k === ts.SyntaxKind.PlusToken) {
      if (typeof a === "string" || typeof b === "string") {
        if ((typeof a !== "string" && typeof a !== "number") || (typeof b !== "string" && typeof b !== "number")) return fail(env, n, "+ on non-primitive values");
        return String(a) + String(b);
      }
      if (typeof a === "number" && typeof b === "number") return a + b;
      return fail(env, n, "+ on non-primitive values");
    }
    if (typeof a !== "number" || typeof b !== "number") return fail(env, n, "arithmetic on a non-number");
    switch (k) {
      case ts.SyntaxKind.MinusToken:
        return a - b;
      case ts.SyntaxKind.AsteriskToken:
        return a * b;
      case ts.SyntaxKind.SlashToken:
        return a / b;
      case ts.SyntaxKind.AsteriskAsteriskToken:
        return Math.pow(a, b);
      case ts.SyntaxKind.PercentToken:
        return a % b;
      default:
        return fail(env, n, `unsupported operator ${ts.tokenToString(k) ?? k}`);
    }
  }
  if (ts.isArrayLiteralExpression(n)) {
    return n.elements.map((e) => {
      if (ts.isSpreadElement(e)) return fail(env, e, "spread element");
      return evalNode(env, e);
    });
  }
  if (ts.isObjectLiteralExpression(n)) {
    const out: Record<string, unknown> = {};
    for (const p of n.properties) {
      if (ts.isPropertyAssignment(p)) out[propName(env, p.name)] = evalNode(env, p.initializer);
      else if (ts.isShorthandPropertyAssignment(p)) out[p.name.text] = lookup(env, p.name.text, p);
      else fail(env, p, "object member that is not a plain property (method, getter or spread)");
    }
    return out;
  }
  if (ts.isIdentifier(n)) {
    if (n.text === "undefined") return undefined;
    return lookup(env, n.text, n);
  }
  if (ts.isPropertyAccessExpression(n)) {
    if (ts.isIdentifier(n.expression) && n.expression.text === "Math") {
      const c = MATH_CONSTS[n.name.text];
      if (c === undefined) return fail(env, n, `Math.${n.name.text} is not whitelisted`);
      return c;
    }
    const obj = evalNode(env, n.expression);
    if (obj && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, n.name.text)) return (obj as Record<string, unknown>)[n.name.text];
    return fail(env, n, `no property ${n.name.text}`);
  }
  if (ts.isElementAccessExpression(n)) {
    const obj = evalNode(env, n.expression);
    const key = evalNode(env, n.argumentExpression);
    if (obj && typeof obj === "object" && (typeof key === "string" || typeof key === "number") && Object.prototype.hasOwnProperty.call(obj, key)) {
      return (obj as Record<string, unknown>)[String(key)];
    }
    return fail(env, n, "element access outside a known constant");
  }
  if (ts.isCallExpression(n)) {
    const f = n.expression;
    if (ts.isPropertyAccessExpression(f) && ts.isIdentifier(f.expression) && f.expression.text === "Math" && MATH_FUNCS[f.name.text]) {
      const args = n.arguments.map((x) => evalNode(env, x));
      if (!args.every((x) => typeof x === "number")) return fail(env, n, "Math call with a non-number argument");
      return MATH_FUNCS[f.name.text](...(args as number[]));
    }
    return fail(env, n, "function call outside the Math whitelist");
  }
  return fail(env, n, `${ts.SyntaxKind[n.kind]} is not a literal form`);
}

function lookup(env: Env, name: string, at: ts.Node): unknown {
  if (env.cache.has(name)) return env.cache.get(name);
  const init = env.consts.get(name);
  if (!init) return fail(env, at, `unknown name ${name}`);
  if (env.busy.has(name)) return fail(env, at, `circular constant ${name}`);
  env.busy.add(name);
  try {
    const v = evalNode(env, init);
    env.cache.set(name, v);
    return v;
  } finally {
    env.busy.delete(name);
  }
}

/** Evaluates the properties of an object literal one at a time; a property that is not literal (a function, say) is skipped and named. */
export function evalObjectLoose(env: Env, n: ts.ObjectLiteralExpression): { value: Record<string, unknown>; skipped: string[] } {
  const value: Record<string, unknown> = {};
  const skipped: string[] = [];
  for (const p of n.properties) {
    if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) {
      skipped.push(ts.isMethodDeclaration(p) && ts.isIdentifier(p.name) ? p.name.text : "?");
      continue;
    }
    const name = propName(env, p.name);
    try {
      value[name] = ts.isShorthandPropertyAssignment(p) ? lookup(env, p.name.text, p) : evalNode(env, p.initializer);
    } catch (e) {
      if (!(e instanceof ConvertError)) throw e;
      skipped.push(name);
    }
  }
  return { value, skipped };
}

/** Test and tooling helper: evaluates an arithmetic expression given as text, with the same whitelist. */
export function evalExpressionText(text: string): number {
  const sf = parseSource(`(${text});`, "expr.js");
  const stmt = sf.statements[0];
  if (!stmt || !ts.isExpressionStatement(stmt)) throw new ConvertError("not an expression", "expr.js", 1);
  const env: Env = { file: "expr.js", sf, consts: new Map(), cache: new Map(), busy: new Set() };
  const v = evalNode(env, stmt.expression);
  if (typeof v !== "number") throw new ConvertError("expression is not a number", "expr.js", 1);
  return v;
}

// ---------------------------------------------------------------------------------------------------------------
// Collecting lessons, augmentations, glossary terms and figure objects from one file
// ---------------------------------------------------------------------------------------------------------------

export type Call = { kind: "register" | "augment" | "terms"; id?: string; obj: ts.ObjectLiteralExpression; line: number };
export type LoadedFile = { env: Env; calls: Call[]; glossaryTable?: ts.ObjectLiteralExpression };

function unwrap(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

function scanScope(env: Env, statements: readonly ts.Statement[], depth: number) {
  for (const st of statements) {
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!(ts.isIdentifier(d.name) && d.initializer)) continue;
        const init = unwrap(d.initializer);
        const callee = ts.isCallExpression(init) ? unwrap(init.expression) : undefined;
        if (depth < 3 && callee && (ts.isArrowFunction(callee) || ts.isFunctionExpression(callee)) && ts.isBlock(callee.body)) {
          // `const Glossary = (() => { const T = {...}; ... })();`
          scanScope(env, callee.body.statements, depth + 1);
        } else if (!env.consts.has(d.name.text)) env.consts.set(d.name.text, d.initializer);
      }
    } else if (ts.isExpressionStatement(st) && depth < 3) {
      const e = unwrap(st.expression);
      if (ts.isCallExpression(e)) {
        const callee = unwrap(e.expression);
        if ((ts.isArrowFunction(callee) || ts.isFunctionExpression(callee)) && callee.body && ts.isBlock(callee.body)) {
          scanScope(env, callee.body.statements, depth + 1);
        }
      }
    }
  }
}

/** Parses one file and finds `Tutor.register({...})`, `A("id", {...})` / `Tutor.augment`, `Tutor.terms({...})` and the glossary table `const T = {...}`. */
export function loadFile(text: string, fileName: string): LoadedFile {
  const sf = parseSource(text, fileName);
  const env: Env = { file: fileName, sf, consts: new Map(), cache: new Map(), busy: new Set() };
  scanScope(env, sf.statements, 0);
  const calls: Call[] = [];
  let glossaryTable: ts.ObjectLiteralExpression | undefined;
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const callee = n.expression.getText(sf);
      const a0 = n.arguments[0];
      const a1 = n.arguments[1];
      const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
      if (callee === "Tutor.register" && a0 && ts.isObjectLiteralExpression(a0)) calls.push({ kind: "register", obj: a0, line });
      else if ((callee === "Tutor.augment" || callee === "A") && a0 && ts.isStringLiteral(a0) && a1 && ts.isObjectLiteralExpression(a1)) {
        calls.push({ kind: "augment", id: a0.text, obj: a1, line });
      } else if ((callee === "Tutor.terms" || callee === "terms") && a0 && ts.isObjectLiteralExpression(a0)) calls.push({ kind: "terms", obj: a0, line });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  const t = env.consts.get("T");
  if (t && ts.isObjectLiteralExpression(t)) glossaryTable = t;
  return { env, calls, glossaryTable };
}

// ---------------------------------------------------------------------------------------------------------------
// Markup
// ---------------------------------------------------------------------------------------------------------------

export type MarkupNotes = { tags: string[]; lessonLinks: string[]; termKeys: string[] };

/** `getTermKey` maps a source term key to ours (kebab-case, with aliases to existing entries). */
export type MarkupOptions = { termKey: (key: string) => string };

export const kebab = (s: string): string => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** A kebab-case anchor id from a heading's text. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const PROTECT = /```[\s\S]*?```|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|`[^`\n]*`/g;

/**
 * Maps the source's lesson markup to ours: `[[lesson:d7|lesson D7]]` to a Markdown link, `<code>`, `<b>`, `<strong>`,
 * `<i>`, `<em>` to Markdown, `[[term|text]]` to our term key. Code and maths are left exactly as they are. Any other
 * HTML tag is left alone and reported in `notes.tags`.
 */
export function convertMarkup(md: string, opts: MarkupOptions, notes?: MarkupNotes): string {
  const parts: { text: string; keep: boolean }[] = [];
  let last = 0;
  for (const m of md.matchAll(PROTECT)) {
    const at = m.index ?? 0;
    if (at > last) parts.push({ text: md.slice(last, at), keep: false });
    parts.push({ text: m[0], keep: true });
    last = at + m[0].length;
  }
  if (last < md.length) parts.push({ text: md.slice(last), keep: false });
  return parts
    .map((p) => {
      if (p.keep) return p.text;
      let s = p.text;
      s = s.replace(/\[\[lesson:([a-z]\d{1,2})(#[a-z0-9-]+)?\|([^\]]+)\]\]/g, (_m, id: string, anchor: string | undefined, text: string) => {
        notes?.lessonLinks.push(id);
        return `[${text}](/learn/${id}${anchor ?? ""})`;
      });
      s = s.replace(/\[\[([A-Za-z0-9_-]+)\|([^\]]+)\]\]/g, (_m, key: string, text: string) => {
        const ours = opts.termKey(key);
        notes?.termKeys.push(key);
        return `[[${ours}|${text}]]`;
      });
      s = s.replace(/<code>([\s\S]*?)<\/code>/g, (_m, c: string) => (c.includes("`") ? `\`\` ${c} \`\`` : `\`${c}\``));
      s = s.replace(/<(b|strong)>([\s\S]*?)<\/\1>/g, "**$2**");
      s = s.replace(/<(i|em)>([\s\S]*?)<\/\1>/g, "*$2*");
      for (const t of s.matchAll(/<\/?[a-zA-Z][^>]*>/g)) notes?.tags.push(t[0]);
      return s;
    })
    .join("");
}

/** The TeX of every `$..$` and `$$..$$` in a Markdown string (code fences ignored): the same rule as the integrity test. */
export function mathSegments(md: string): { tex: string; display: boolean }[] {
  const s = md.replace(/```[\s\S]*?```/g, "");
  const found: { tex: string; display: boolean }[] = [];
  const rest = s.replace(/\$\$([\s\S]+?)\$\$/g, (_m, t: string) => (found.push({ tex: t, display: true }), " "));
  rest.replace(/\$([^$\n]+?)\$/g, (_m, t: string) => (found.push({ tex: t, display: false }), " "));
  return found;
}

// ---------------------------------------------------------------------------------------------------------------
// Source lesson -> our lesson
// ---------------------------------------------------------------------------------------------------------------

export type OurBlock =
  | { kind: "p"; md: string }
  | { kind: "h"; id: string; text: string }
  | { kind: "callout"; tone: "note" | "aside" | "warn"; md: string }
  | { kind: "figure"; id: string; caption?: string };

export type OurLesson = {
  id: string;
  track: string;
  title: string;
  blurb: string;
  keywords: string[];
  terms: string[];
  prereq: string[];
  goals: string[];
  body: OurBlock[];
  takeaways: string[];
  checks: { id: string; prompt: string; options: { md: string; correct?: true; why: string }[] }[];
  exercises: { id: string; prompt: string; answer: { type: "number"; value: number; tol?: number; abs?: number; unit?: string } | { type: "text"; accept: string[] }; hint: string; solution: string }[];
  readings: { title: string; authors: string; year: number; url?: string; why: string }[];
  source: { smileyId: string; files: string[]; mode: "verbatim" };
  /** Things the converter could not do and the adapter must (not emitted as data; written into the file header). */
  manual?: string[];
  /** Changes the converter made on purpose, listed in the file header. */
  edits?: string[];
};

export type FigureInfo = {
  ident: string;
  figureId: string;
  title: string;
  caption: string;
  note?: string;
  kind?: string;
  term?: string;
  controls: { type?: string; key?: string; label?: string; min?: number; max?: number; step?: number; value?: number | string | boolean; options?: unknown }[];
  skipped: string[];
};

/** Reads a figure object (`const figX = { id, title, caption, controls, ... }`): its string properties and control labels. */
export function readFigure(env: Env, ident: string, node: ts.ObjectLiteralExpression): FigureInfo | null {
  const { value, skipped } = evalObjectLoose(env, node);
  if (typeof value.id !== "string") return null;
  const controls: FigureInfo["controls"] = [];
  for (const p of node.properties) {
    if (ts.isPropertyAssignment(p) && propName(env, p.name) === "controls" && ts.isArrayLiteralExpression(p.initializer)) {
      for (const el of p.initializer.elements) {
        if (!ts.isObjectLiteralExpression(el)) continue;
        const c = evalObjectLoose(env, el).value;
        controls.push({
          type: typeof c.type === "string" ? c.type : undefined,
          key: typeof c.key === "string" ? c.key : undefined,
          label: typeof c.label === "string" ? c.label : undefined,
          min: typeof c.min === "number" ? c.min : undefined,
          max: typeof c.max === "number" ? c.max : undefined,
          step: typeof c.step === "number" ? c.step : undefined,
          value: typeof c.value === "number" || typeof c.value === "string" || typeof c.value === "boolean" ? c.value : undefined,
          options: c.options,
        });
      }
    }
  }
  const str = (k: string) => (typeof value[k] === "string" ? (value[k] as string) : undefined);
  return { ident, figureId: value.id, title: str("title") ?? "", caption: str("caption") ?? "", note: str("note"), kind: str("kind"), term: str("term"), controls, skipped };
}

export type ConvertContext = {
  /** Source term key to our key. */
  termKey: (key: string) => string;
  /** Looks up a figure object by the identifier a lesson body uses. */
  figures: Map<string, FigureInfo>;
  notes: MarkupNotes;
  /** Files each field came from, filled in by the caller. */
  files: string[];
  /** Lesson ids in syllabus order: a prerequisite that comes later cannot be kept. */
  order: string[];
};

const TONES = ["note", "aside", "warn"] as const;
const REGISTER_KEYS = new Set(["id", "track", "title", "mins", "blurb", "terms", "keywords", "prereq", "stanford", "goals", "body", "takeaways", "exercises", "quiz", "checks", "readings", "unlocks"]);
export const KNOWN_KEYS = REGISTER_KEYS;

type Raw = Record<string, unknown>;

function str(env: Env, node: ts.Node | undefined, v: unknown, what: string): string {
  if (typeof v !== "string") return fail(env, node as ts.Node, `${what} is not a string`);
  return v;
}

function readQuestion(env: Env, node: ts.Node, q: unknown, ctx: ConvertContext, id: string) {
  const o = q as Raw;
  if (!o || typeof o !== "object") return fail(env, node, "question is not an object");
  const options = o.options;
  if (!Array.isArray(options)) return fail(env, node, "question has no options array");
  return {
    id,
    prompt: convertMarkup(str(env, node, o.q, "question text"), { termKey: ctx.termKey }, ctx.notes),
    options: options.map((raw) => {
      const op = raw as Raw;
      const opt: { md: string; correct?: true; why: string } = {
        md: convertMarkup(str(env, node, op.label, "option label"), { termKey: ctx.termKey }, ctx.notes),
        why: convertMarkup(typeof op.why === "string" ? op.why : "", { termKey: ctx.termKey }, ctx.notes),
      };
      if (op.right) opt.correct = true;
      return opt;
    }),
  };
}

function bodyBlocks(env: Env, body: ts.ArrayLiteralExpression, ctx: ConvertContext): OurBlock[] {
  const out: OurBlock[] = [];
  const used = new Set<string>();
  const mk = { termKey: ctx.termKey };
  for (const el of body.elements) {
    if (ts.isObjectLiteralExpression(el)) {
      const keys = el.properties.map((p) => (ts.isPropertyAssignment(p) ? propName(env, p.name) : "?"));
      const figProp = el.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && propName(env, p.name) === "fig");
      if (figProp) {
        const ident = figProp.initializer.getText(env.sf);
        const fig = ctx.figures.get(ident);
        if (!fig) return fail(env, el, `figure ${ident} not found`);
        const block: OurBlock = { kind: "figure", id: fig.figureId };
        if (fig.caption) block.caption = convertMarkup(fig.caption, mk, ctx.notes);
        out.push(block);
        continue;
      }
      const v = evalNode(env, el) as Raw;
      if ("h" in v) {
        const text = str(env, el, v.h, "heading");
        let id = slugify(text) || "section";
        let n = 2;
        while (used.has(id)) id = `${slugify(text)}-${n++}`;
        used.add(id);
        out.push({ kind: "h", id, text: convertMarkup(text, mk, ctx.notes) });
        continue;
      }
      const tone = TONES.find((t) => t in v);
      if (tone) {
        out.push({ kind: "callout", tone, md: convertMarkup(str(env, el, v[tone], tone), mk, ctx.notes) });
        continue;
      }
      return fail(env, el, `unknown body block with keys ${keys.join(",")}`);
    }
    const v = evalNode(env, el);
    out.push({ kind: "p", md: convertMarkup(str(env, el, v, "body paragraph"), mk, ctx.notes) });
  }
  return out;
}

export type LessonParts = { register: Call; augments: Call[] };

/** Builds our lesson from the source's `Tutor.register` object and every `augment` object for the same id. */
export function buildLesson(parts: LessonParts, envOf: (c: Call) => Env, ctx: ConvertContext, fileOf: (c: Call) => string): { lesson: OurLesson; unknownKeys: string[] } {
  const reg = parts.register;
  const env = envOf(reg);
  const mk = { termKey: ctx.termKey };
  const unknownKeys: string[] = [];
  const questions: { node: ts.Node; q: unknown; env: Env }[] = [];
  const exerciseSrc: { node: ts.ObjectLiteralExpression; v: Raw; skipped: string[]; env: Env }[] = [];
  const fields: Record<string, { node: ts.Node; v: unknown; env: Env }> = {};
  const files = new Set<string>([fileOf(reg)]);

  const take = (c: Call) => {
    const cenv = envOf(c);
    for (const p of c.obj.properties) {
      if (!ts.isPropertyAssignment(p)) {
        fail(cenv, p, "lesson member that is not a plain property");
        continue;
      }
      const name = propName(cenv, p.name);
      if (!KNOWN_KEYS.has(name)) unknownKeys.push(name);
      if (name === "body") {
        if (!ts.isArrayLiteralExpression(p.initializer)) fail(cenv, p, "body is not an array");
        fields.body = { node: p.initializer, v: undefined, env: cenv };
        continue;
      }
      if (name === "quiz") {
        questions.unshift({ node: p.initializer, q: evalNode(cenv, p.initializer), env: cenv });
        continue;
      }
      if (name === "checks") {
        const arr = evalNode(cenv, p.initializer);
        if (!Array.isArray(arr)) fail(cenv, p, "checks is not an array");
        for (const q of arr as unknown[]) questions.push({ node: p.initializer, q, env: cenv });
        continue;
      }
      if (name === "exercises") {
        const arr = ts.isArrayLiteralExpression(p.initializer) ? p.initializer : fail(cenv, p, "exercises is not an array literal");
        for (const e of arr.elements) {
          if (!ts.isObjectLiteralExpression(e)) fail(cenv, e, "exercise is not an object literal");
          else {
            const { value, skipped } = evalObjectLoose(cenv, e);
            exerciseSrc.push({ node: e, v: value, skipped, env: cenv });
          }
        }
        continue;
      }
      if (name === "unlocks" || name === "stanford" || name === "mins") continue;
      fields[name] = { node: p.initializer, v: evalNode(cenv, p.initializer), env: cenv };
    }
    files.add(fileOf(c));
  };
  take(reg);
  for (const a of parts.augments) take(a);

  const get = (k: string): unknown => fields[k]?.v;
  const text = (k: string): string => {
    const f = fields[k];
    if (!f) return fail(env, reg.obj, `lesson has no ${k}`);
    return convertMarkup(str(f.env, f.node, f.v, k), mk, ctx.notes);
  };
  const strings = (k: string): string[] => {
    const f = fields[k];
    if (!f) return [];
    if (!Array.isArray(f.v)) return fail(f.env, f.node, `${k} is not an array`);
    return (f.v as unknown[]).map((s) => convertMarkup(str(f.env, f.node, s, k), mk, ctx.notes));
  };

  const id = String(get("id"));
  const kw = get("keywords");
  const terms = Array.isArray(get("terms")) ? (get("terms") as string[]).map(ctx.termKey) : [];
  const prereqAll = Array.isArray(get("prereq")) ? (get("prereq") as string[]) : [];
  const edits: string[] = [];
  const here = ctx.order.indexOf(id);
  const prereq = prereqAll.filter((p) => {
    if (here >= 0 && ctx.order.indexOf(p) > here) {
      edits.push(`(auto) prerequisite ${p} dropped: it comes later in our syllabus order, so it cannot be listed as "before this" (the lesson text still mentions it)`);
      return false;
    }
    return true;
  });
  const readings = Array.isArray(get("readings"))
    ? (get("readings") as Raw[]).map((r) => {
        const out: OurLesson["readings"][number] = {
          title: String(r.title),
          authors: String(r.who),
          year: Number(r.year),
          why: convertMarkup(typeof r.why === "string" ? r.why : "", mk, ctx.notes),
        };
        if (typeof r.url === "string") out.url = r.url;
        return out;
      })
    : [];
  const manual: string[] = [];
  const exercises: OurLesson["exercises"] = exerciseSrc.map((e, i) => {
    const x = e.v;
    if (e.skipped.includes("answer")) {
      // The answer calls a function defined in the source (never run). The adapter works it out by hand.
      const prop = e.node.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && propName(e.env, p.name) === "answer");
      const srcText = prop ? prop.initializer.getText(e.env.sf).replace(/\s+/g, " ") : "?";
      manual.push(`e${i + 1}: answer is the expression ${srcText} in the source, which is a function of the original; compute it by hand (value is NaN until then)`);
      return {
        id: `e${i + 1}`,
        prompt: convertMarkup(str(e.env, e.node, x.q, "exercise question"), mk, ctx.notes),
        hint: convertMarkup(typeof x.hint === "string" ? x.hint : "", mk, ctx.notes),
        solution: convertMarkup(typeof x.solution === "string" ? x.solution : "", mk, ctx.notes),
        answer: { type: "number" as const, value: NaN, ...(typeof x.tol === "number" ? { tol: x.tol } : {}), ...(typeof x.unit === "string" ? { unit: x.unit } : {}) },
      };
    }
    const base = {
      id: `e${i + 1}`,
      prompt: convertMarkup(str(e.env, e.node, x.q, "exercise question"), mk, ctx.notes),
      hint: convertMarkup(typeof x.hint === "string" ? x.hint : "", mk, ctx.notes),
      solution: convertMarkup(typeof x.solution === "string" ? x.solution : "", mk, ctx.notes),
    };
    if (typeof x.answer === "number") {
      const a: { type: "number"; value: number; tol?: number; abs?: number; unit?: string } = { type: "number", value: x.answer };
      if (typeof x.tol === "number") a.tol = x.tol;
      if (typeof x.abs === "number") a.abs = x.abs;
      else if (a.tol === 0) {
        a.abs = 1e-9; // the original's default slack for an exact answer
        edits.push(`(auto) e${i + 1}: tol 0 with abs 1e-9 added (the original's default slack for an exact answer)`);
      }
      if (typeof x.unit === "string") a.unit = x.unit;
      return { ...base, answer: a };
    }
    const accept = ([] as unknown[]).concat(x.answer).map(String);
    return { ...base, answer: { type: "text" as const, accept } };
  });

  const bodyField = fields.body;
  const body = bodyField ? bodyBlocks(bodyField.env, bodyField.node as ts.ArrayLiteralExpression, ctx) : [];
  const lesson: OurLesson = {
    id,
    track: String(get("track")),
    title: String(get("title")),
    blurb: text("blurb"),
    keywords: typeof kw === "string" ? kw.split(/\s+/).filter(Boolean) : [],
    terms: [...new Set(terms)],
    prereq,
    goals: strings("goals"),
    body,
    takeaways: strings("takeaways"),
    checks: questions.map((q, i) => readQuestion(q.env, q.node, q.q, ctx, `q${i + 1}`)),
    exercises,
    readings,
    source: { smileyId: id, files: [...files], mode: "verbatim" },
    manual,
    edits,
  };
  return { lesson, unknownKeys: [...new Set(unknownKeys)] };
}

// ---------------------------------------------------------------------------------------------------------------
// Emitting TypeScript
// ---------------------------------------------------------------------------------------------------------------

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function emitString(s: string): string {
  if (!s.includes("\n")) return JSON.stringify(s);
  // Multi-line text (tables, code fences) stays readable as a template literal.
  return `\`${s.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${")}\``;
}

/** Pretty-prints a JSON-like value as a TypeScript expression (2-space indent, template literals for multi-line strings). */
export function emitValue(v: unknown, indent = 0): string {
  const pad = "  ".repeat(indent);
  const pad1 = "  ".repeat(indent + 1);
  if (typeof v === "string") return emitString(v);
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NaN";
  if (typeof v === "boolean" || v === null) return String(v);
  if (Array.isArray(v)) {
    if (v.length === 0) return "[]";
    if (v.every((x) => typeof x === "string" && !x.includes("\n") && x.length < 24)) return `[${v.map((x) => JSON.stringify(x)).join(", ")}]`;
    return `[\n${v.map((x) => `${pad1}${emitValue(x, indent + 1)},`).join("\n")}\n${pad}]`;
  }
  if (v && typeof v === "object") {
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    if (entries.length === 0) return "{}";
    const flat = entries.every(([, x]) => typeof x === "number" || typeof x === "boolean" || (typeof x === "string" && !x.includes("\n") && x.length < 40));
    const key = (k: string) => (IDENT.test(k) ? k : JSON.stringify(k));
    if (flat) return `{ ${entries.map(([k, x]) => `${key(k)}: ${emitValue(x)}`).join(", ")} }`;
    return `{\n${entries.map(([k, x]) => `${pad1}${key(k)}: ${emitValue(x, indent + 1)},`).join("\n")}\n${pad}}`;
  }
  return "undefined";
}

/** The text of `content/en/lessons/<id>.ts` as first generated (before hand adaptation). */
export function emitLessonFile(l: OurLesson, sourceFiles: string): string {
  const ordered = {
    id: l.id,
    track: l.track,
    title: l.title,
    blurb: l.blurb,
    keywords: l.keywords,
    terms: l.terms,
    prereq: l.prereq,
    goals: l.goals,
    body: l.body,
    takeaways: l.takeaways,
    checks: l.checks,
    exercises: l.exercises,
    readings: l.readings,
    source: l.source,
  };
  const manual = [...(l.edits ?? []).map((m) => ` *  ${m}`), ...(l.manual ?? []).map((m) => ` *  (manual, open) ${m}`)].join("\n");
  const header = `/*
 * source: smiley ${l.id}; files: ${sourceFiles}
 * mode: verbatim. Generated by scripts/learn/convert-smiley.mts from the source text, then hand-adapted.
 * Allowed edits: (a) markup to our Markdown/KaTeX, (b) references to the original app/engine and numbers it measured on
 * its own machine or model, (c) clear factual errors. Every (b)/(c) edit is listed here:
 * EDITS:
${manual || " *  (none yet)"}
 */`;
  return `import type { Lesson } from "@/modules/learn/types";\n\n${header}\nconst lesson: Lesson = ${emitValue(ordered)};\n\nexport default lesson;\n`;
}

// ---------------------------------------------------------------------------------------------------------------
// Report helpers
// ---------------------------------------------------------------------------------------------------------------

/** Lines that name the original product, its engine, or its machine: what the adaptation step has to look at. */
export const PRODUCT_WORDS = /Smiley|Explore|GNE|wspedit|this machine|your machine|installed|catalogue|Settings →|llama\.cpp|Core\b/;

export type Finding = { lesson: string; where: string; text: string };

/** Every sentence-sized piece of text containing a product word, with the field it sits in. */
export function productFindings(lesson: OurLesson): Finding[] {
  const out: Finding[] = [];
  const scan = (where: string, s: string) => {
    for (const line of s.split(/\n/)) {
      const m = PRODUCT_WORDS.exec(line);
      if (!m) continue;
      const from = Math.max(0, m.index - 60);
      out.push({ lesson: lesson.id, where, text: `${from > 0 ? "…" : ""}${line.slice(from, m.index + 100).trim()}${m.index + 100 < line.length ? "…" : ""}` });
    }
  };
  scan("title", lesson.title);
  scan("blurb", lesson.blurb);
  lesson.goals.forEach((g, i) => scan(`goals[${i}]`, g));
  lesson.body.forEach((b, i) => {
    if (b.kind === "p" || b.kind === "callout") scan(`body[${i}]${b.kind === "callout" ? ` ${b.tone}` : ""}`, b.md);
    else if (b.kind === "h") scan(`body[${i}] heading`, b.text);
    else if (b.caption) scan(`body[${i}] caption of ${b.id}`, b.caption);
  });
  lesson.takeaways.forEach((t, i) => scan(`takeaways[${i}]`, t));
  lesson.checks.forEach((q) => {
    scan(`${q.id} prompt`, q.prompt);
    q.options.forEach((o, j) => {
      scan(`${q.id} option ${j + 1}`, o.md);
      scan(`${q.id} option ${j + 1} why`, o.why);
    });
  });
  lesson.exercises.forEach((e) => {
    scan(`${e.id} prompt`, e.prompt);
    scan(`${e.id} hint`, e.hint);
    scan(`${e.id} solution`, e.solution);
  });
  lesson.readings.forEach((r, i) => {
    scan(`readings[${i}] title`, r.title);
    scan(`readings[${i}] why`, r.why);
  });
  return out;
}

export type Counts = { blocks: number; paragraphs: number; headings: number; callouts: number; figures: number; exercises: number; questions: number; readings: number; goals: number; takeaways: number; terms: number };

export function countLesson(l: OurLesson): Counts {
  return {
    blocks: l.body.length,
    paragraphs: l.body.filter((b) => b.kind === "p").length,
    headings: l.body.filter((b) => b.kind === "h").length,
    callouts: l.body.filter((b) => b.kind === "callout").length,
    figures: l.body.filter((b) => b.kind === "figure").length,
    exercises: l.exercises.length,
    questions: l.checks.length,
    readings: l.readings.length,
    goals: l.goals.length,
    takeaways: l.takeaways.length,
    terms: l.terms.length,
  };
}

/** Every markdown string a reader sees in a lesson, with the field name. */
export function lessonTexts(l: OurLesson): { where: string; md: string }[] {
  const out: { where: string; md: string }[] = [{ where: "blurb", md: l.blurb }];
  l.goals.forEach((g, i) => out.push({ where: `goals[${i}]`, md: g }));
  l.body.forEach((b, i) => {
    if (b.kind === "p" || b.kind === "callout") out.push({ where: `body[${i}]`, md: b.md });
    else if (b.kind === "figure" && b.caption) out.push({ where: `body[${i}] caption`, md: b.caption });
  });
  l.takeaways.forEach((t, i) => out.push({ where: `takeaways[${i}]`, md: t }));
  l.checks.forEach((q) => {
    out.push({ where: `${q.id} prompt`, md: q.prompt });
    q.options.forEach((o, j) => out.push({ where: `${q.id} option ${j + 1}`, md: o.md }, { where: `${q.id} option ${j + 1} why`, md: o.why }));
  });
  l.exercises.forEach((e) => out.push({ where: `${e.id} prompt`, md: e.prompt }, { where: `${e.id} hint`, md: e.hint }, { where: `${e.id} solution`, md: e.solution }));
  l.readings.forEach((r, i) => out.push({ where: `readings[${i}] why`, md: r.why }));
  return out;
}
