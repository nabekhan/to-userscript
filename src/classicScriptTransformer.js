const { parse } = require("acorn");

/**
 * Lowers Program-level lexical declarations so separately wrapped extension
 * files can still share their classic-script globals.
 *
 * Each generated file has its own try/catch for runtime-error isolation. A
 * declaration left as `let`, `const`, or `class` would consequently be scoped
 * to that try block and disappear before the next manifest file runs. `var`
 * remains scoped to the generated registration/background function, which is
 * the closest executable approximation available without evaluating code in
 * the page realm.
 *
 * Parsing before editing is intentional: textual/regular-expression rewrites
 * cannot safely distinguish declarations from strings, comments, for-loop
 * bindings, or nested scopes.
 *
 * @param {string} input Classic-script source.
 * @param {string} [filePath] Path used in conversion diagnostics.
 * @returns {{identifierNames: Set<string>, transformed: string}} Lowered source
 * and normalized Identifier names used to avoid generated-name collisions.
 */
function analyzeClassicScript(input, filePath = "extension script") {
  const source = String(input);
  let program;

  try {
    program = parse(source, {
      ecmaVersion: "latest",
      sourceType: "script",
    });
  } catch (error) {
    const location = error?.loc
      ? `:${error.loc.line}:${error.loc.column + 1}`
      : "";
    const diagnostic = new SyntaxError(
      `Cannot convert ${filePath}${location}: ${error?.message || error}`,
      { cause: error },
    );
    throw diagnostic;
  }

  const identifierNames = new Set();
  const nodes = [program];
  while (nodes.length > 0) {
    const node = nodes.pop();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (const value of node) nodes.push(value);
      continue;
    }
    if (node.type === "Identifier") identifierNames.add(node.name);
    for (const value of Object.values(node)) {
      if (value && typeof value === "object") nodes.push(value);
    }
  }

  const edits = [];
  const declarationPrelude = [];

  // A hashbang is legal only at the beginning of an individual Script parse
  // unit. It is no longer at the beginning after assembly, so preserve it as a
  // normal line comment instead.
  if (source.startsWith("#!")) {
    edits.push({ start: 0, end: 2, replacement: "//" });
  }

  for (const statement of program.body) {
    if (
      statement.type === "VariableDeclaration" &&
      (statement.kind === "let" || statement.kind === "const")
    ) {
      const keyword = source.slice(
        statement.start,
        statement.start + statement.kind.length,
      );
      if (keyword !== statement.kind) {
        throw new Error(
          `Could not locate top-level ${statement.kind} declaration in ${filePath}`,
        );
      }
      edits.push({
        start: statement.start,
        end: statement.start + statement.kind.length,
        replacement: "var",
      });
      continue;
    }

    if (statement.type === "ClassDeclaration" && statement.id) {
      const original = source.slice(statement.start, statement.end);
      edits.push({
        start: statement.start,
        end: statement.end,
        replacement: `var ${statement.id.name} = ${original};`,
      });
      continue;
    }

    if (statement.type === "FunctionDeclaration" && statement.id) {
      // Function declarations are instantiated before a classic script starts
      // evaluating. Move their assignments to a per-file prelude so calls that
      // precede the textual declaration keep working. Source order also gives
      // duplicate declarations the specified last-declaration-wins result.
      const original = source.slice(statement.start, statement.end);
      declarationPrelude.push(`var ${statement.id.name} = ${original};`);
      edits.push({
        start: statement.start,
        end: statement.end,
        replacement: "",
      });
    }
  }

  let transformed = source;
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    transformed =
      transformed.slice(0, edit.start) +
      edit.replacement +
      transformed.slice(edit.end);
  }
  return {
    identifierNames,
    transformed:
      declarationPrelude.length > 0
        ? `${declarationPrelude.join("\n")}\n${transformed}`
        : transformed,
  };
}

/**
 * @param {string} input Classic-script source.
 * @param {string} [filePath] Path used in conversion diagnostics.
 * @returns {string} Source safe to place in one per-file try block.
 */
function transformClassicScript(input, filePath = "extension script") {
  return analyzeClassicScript(input, filePath).transformed;
}

module.exports = { analyzeClassicScript, transformClassicScript };
