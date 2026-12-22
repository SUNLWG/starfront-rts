import { build } from 'vite';
/**
 * Flattens the Vite build into one self-contained page.
 *
 * The artifact host supplies its own <!doctype>/<head>/<body> wrapper, so the
 * published file must be body content only, with CSS and JS inlined rather
 * than linked — no external requests survive the host's CSP.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Build a separate, fully embedded version. The Pages build can cache art
// independently while the standalone host can load everything from one file.
const result = await build({
  root,
  build: {
    write: false,
    assetsInlineLimit: () => true,
    sourcemap: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const files = result.output;
const entry = files.find(file => file.type === 'chunk' && file.isEntry);
const styles = files.find(file => file.type === 'asset' && file.fileName.endsWith('.css'));
const page = files.find(file => file.fileName === 'index.html');
if (!entry || !styles || !page) throw new Error('Incomplete standalone build');
const css = styles.source;
const html = page.source;
let js = entry.code;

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
