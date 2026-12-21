/**
 * Flattens the Vite build into one self-contained page.
 *
 * The artifact host supplies its own <!doctype>/<head>/<body> wrapper, so the
 * published file must be body content only, with CSS and JS inlined rather
 * than linked — no external requests survive the host's CSP.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const assets = join(dist, 'assets');

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const files = readdirSync(assets);

const cssFile = files.find((f) => f.endsWith('.css'));
const jsFile = files.find((f) => f.endsWith('.js'));
if (!cssFile || !jsFile) throw new Error('Expected a built .css and .js in dist/assets');

const css = readFileSync(join(assets, cssFile), 'utf8');
let js = readFileSync(join(assets, jsFile), 'utf8');

// The .map file is not published, so drop the reference to avoid a 404.
js = js.replace(/\/\/# sourceMappingURL=.*$/m, '');
// A literal </script> inside the bundle would close the inline tag early.
js = js.replace(/<\/script/gi, '<\\/script');

const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
if (!bodyMatch) throw new Error('Could not find <body> in the built index.html');

// Strip the module tag Vite injected; the bundle is inlined below instead.
const body = bodyMatch[1].replace(/<script[^>]*type="module"[^>]*><\/script>/gi, '').trim();

const out = `<title>Ashfall</title>
<style>
${css}
</style>

${body}

<script type="module">
${js}
</script>
`;

const outDir = join(root, 'web');
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, 'ashfall.html');
writeFileSync(outPath, out, 'utf8');

const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
console.log(`wrote ${outPath}`);
console.log(`  css ${kb(css.length)}  js ${kb(js.length)}  total ${kb(out.length)}`);
