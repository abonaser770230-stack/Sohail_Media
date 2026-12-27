import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const projectRequire = createRequire(path.resolve('package.json'));
let ts;
try {
  // Prefer the project's declared TypeScript dependency so the check is reproducible.
  ts = projectRequire('typescript');
} catch {
  // Permit source-only review environments where dependencies are not installed,
  // while avoiding machine-specific absolute paths.
  try {
    const globalModules = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    ts = createRequire(path.join(globalModules, 'package.json'))('typescript');
  } catch {
    console.error('TypeScript is unavailable. Run npm install (or install TypeScript globally) before test:syntax.');
    process.exit(2);
  }
}

const roots = ['src', 'server.ts', 'api'];
const files = [];
function walk(p) {
  if (!fs.existsSync(p)) return;
  const st = fs.statSync(p);
  if (st.isFile()) {
    if (/\.(ts|tsx)$/.test(p) && !p.endsWith('.d.ts')) files.push(p);
    return;
  }
  for (const entry of fs.readdirSync(p)) walk(path.join(p, entry));
}
for (const root of roots) walk(root);
let errors = 0;
if (ts && ts.ScriptTarget && typeof ts.transpileModule === 'function') {
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const result = ts.transpileModule(source, {
      fileName: file,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        experimentalDecorators: true,
      },
    });
    for (const d of result.diagnostics ?? []) {
      if (d.category === ts.DiagnosticCategory.Error) {
        errors++;
        const msg = ts.flattenDiagnosticMessageText(d.messageText, '\n');
        console.error(`${file}: ${msg}`);
      }
    }
  }
} else {
  let esbuild;
  try {
    esbuild = projectRequire('esbuild');
  } catch {
    console.error('Neither legacy TypeScript JS API nor esbuild is available for test:syntax.');
    process.exit(2);
  }
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const loader = file.endsWith('.tsx') ? 'tsx' : 'ts';
    try {
      esbuild.transformSync(source, {
        loader,
        sourcefile: file,
        target: 'es2022',
        jsx: 'automatic',
      });
    } catch (err) {
      const msgs = Array.isArray(err?.errors) ? err.errors : [{ text: err?.message || String(err) }];
      for (const e of msgs) {
        errors++;
        const loc = e.location ? `:${e.location.line}:${e.location.column}` : '';
        console.error(`${file}${loc}: ${e.text}`);
      }
    }
  }
}
console.log(`${errors ? 'FAIL' : 'PASS'}: TypeScript/TSX syntax diagnostics: ${errors}; files scanned: ${files.length}`);
if (errors) process.exit(1);
