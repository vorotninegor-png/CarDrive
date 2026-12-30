import { readFile, writeFile } from 'node:fs/promises';
import { build } from 'vite';

const result = await build({
  build: {
    write: false,
    lib: { entry: 'src/main.ts', formats: ['iife'], name: 'CarDrive' },
  },
});
const output = [result].flat()[0].output;
const script = output.find(file => file.type === 'chunk' && file.isEntry).code;
const css = output.find(file => file.fileName.endsWith('.css')).source;
const template = await readFile('index.html', 'utf8');
const html = template.replace('</head>', () => '<style>' + css + '</style></head>')
  .replace(/  <script>[\s\S]*?<\/body>/, () => '<script>' + script.replace(/<\/script/gi, '<\\/script') + '</script></body>');
await writeFile('CarDrive.html', html);
await writeFile('dist/index.html', html);

const server = await build({
  ssr: { noExternal: true },
  define: { 'process.env.WS_NO_BUFFER_UTIL': 'true', 'process.env.WS_NO_UTF_8_VALIDATE': 'true' },
  build: {
    ssr: 'lan-server.mjs',
    target: 'node20',
    minify: true,
    write: false,
  },
});
const serverOutput = [server].flat()[0].output.find(file => file.type === 'chunk' && file.isEntry);
await writeFile('CarDrive-LAN.mjs', serverOutput.code);
