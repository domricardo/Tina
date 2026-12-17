import * as esbuild from 'esbuild';
import fs from 'fs';
const out = process.argv[2] || 'dist/www';
fs.mkdirSync(out, { recursive: true });
await esbuild.build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', target: ['chrome90'], outfile: out + '/game.js', legalComments: 'none' });
fs.copyFileSync('index.html', out + '/index.html');
fs.copyFileSync('styles.css', out + '/styles.css');
fs.cpSync('fonts', out + '/fonts', { recursive: true });
console.log('built', out, (fs.statSync(out + '/game.js').size / 1024).toFixed(0) + ' KB');
