/**
 * Node loader hooks that let a script import the course's own libraries (`src/modules/learn/lib/*.ts`) although those use the
 * `@/` path alias of the app: `@/x/y` resolves to `<repo>/src/x/y.ts`. Registered by probe-stage2.mts; touches nothing else.
 */
const root = new URL("../../src/", import.meta.url);

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const path = specifier.slice(2);
    const url = new URL(/\.[a-z]+$/.test(path) ? path : `${path}.ts`, root).href;
    return nextResolve(url, context);
  }
  return nextResolve(specifier, context);
}
