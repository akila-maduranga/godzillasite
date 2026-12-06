// A dependency-free bundler for the browser scripts. The site's shared
// modules (shared/*.js) are plain ES modules with named exports; this walks
// the static `import { a, b } from './x.js'` statements from an entry file
// and inlines everything into one script, so the browser downloads one small
// file per page type instead of a tree of modules.
//
// Limits (on purpose): relative imports only, named imports without `as`,
// no default exports, no re-exports. Anything else fails the build loudly.

import { readFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';

const IMPORT_RE = /import\s*(?:\{([^}]*)\}\s*from\s*)?['"](\.[^'"]+)['"]\s*;?/g;
const DECL = /^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm;

function exportsOf(code) {
  const names = new Set();
  for (const m of code.matchAll(/^export\s+(?:async\s+)?(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  for (const m of code.matchAll(/^export\s*\{([^}]*)\}/gm)) for (const n of m[1].split(',')) if (n.trim()) names.add(n.trim());
  return names;
}

export function bundle(entryFile) {
  const modules = new Map(); // absolute path -> { code, imports: [{ file, names }] }
  const order = [];

  function visit(file) {
    if (modules.has(file)) return;
    const code = readFileSync(file, 'utf8');
    if (/^\s*export\s+(default|\{)/m.test(code)) {
      throw new Error(`bundle: ${file} uses a default export or an export list, which is not supported`);
    }
    if (/\bimport\s*\(/.test(code)) throw new Error(`bundle: dynamic import() is not supported (${file})`);
    const imports = [];
    for (const m of code.matchAll(IMPORT_RE)) {
      const names = (m[1] || '').split(',').map(s => s.trim()).filter(Boolean);
      if (names.some(n => /\bas\b/.test(n))) throw new Error(`bundle: "import … as …" is not supported (${file})`);
      const target = resolve(dirname(file), m[2]);
      imports.push({ file: target, names });
      visit(target);
    }
    // every imported name must exist in the module it comes from
    for (const imp of imports) {
      const available = exportsOf(modules.get(imp.file).code);
      for (const name of imp.names) if (!available.has(name)) {
        throw new Error(`bundle: "${name}" is imported from ${imp.file} but not exported there`);
      }
    }
    modules.set(file, { code, imports });
    order.push(file);
  }
  visit(resolve(entryFile));

  // top-level declarations must be unique once the modules share one scope
  const seen = new Map();
  const parts = order.map(file => {
    const { code } = modules.get(file);
    const withoutImports = code.replace(IMPORT_RE, '');
    for (const m of withoutImports.matchAll(DECL)) {
      const name = m[1];
      if (seen.has(name)) throw new Error(`bundle: "${name}" is declared twice (${relative('/', seen.get(name))} and ${relative('/', file)})`);
      seen.set(name, file);
    }
    const name = relative(resolve(entryFile, '../..'), file);
    return `// ---- ${name} ----\n${withoutImports.replace(/^export\s+(?=(?:async\s+)?(?:const|let|var|function|class)\b)/gm, '')}`;
  });
  return parts.join('\n');
}
