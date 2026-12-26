import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'docs', 'chrome-web-store');
const width = 1280;
const height = 800;
const variants = [
  ['used', 'chrome-store-usage-used.png'],
  ['remaining', 'chrome-store-usage-left.png'],
  ['popup', 'chrome-store-popup.png'],
];

// Only a developer tool; the extension itself has no image-processing dependency.
const magick = ['magick', 'convert'].find(command =>
  spawnSync(command, ['-version'], { encoding: 'utf8' }).stdout?.includes('ImageMagick'));
if (!magick) {
  console.error('Install ImageMagick and make magick (or convert) available on PATH.');
  process.exit(1);
}

const readme = readFileSync(join(root, 'README.md'), 'utf8');
const sources = [...readme.matchAll(/<img\b[^>]*\bsrc="(docs\/screenshot-[\w-]+\.png)"/g)]
  .map(match => match[1]);

const jobs = variants.map(([variant, filename]) => {
  const matches = sources.filter(source =>
    source === `docs/screenshot-${variant}.png` ||
    source.startsWith(`docs/screenshot-${variant}-`));
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one README screenshot for ${variant}; got ${matches.length}.`);
  }
  return { source: join(root, matches[0]), filename };
});

mkdirSync(output, { recursive: true });
const staging = mkdtempSync(join(output, '.screenshots-'));
try {
  for (const { source, filename } of jobs) {
    const target = join(staging, filename);
    // Fit without distortion, then center on opaque black. Wide images get
    // letterboxing and the tall popup gets pillarboxing.
    execFileSync(magick, [
      source, '-background', '#000000', '-alpha', 'remove', '-alpha', 'off',
      '-colorspace', 'sRGB', '-filter', 'Lanczos', '-resize', `${width}x${height}`,
      '-gravity', 'center', '-extent', `${width}x${height}`, '-strip',
      `PNG24:${target}`,
    ], { stdio: 'inherit' });
  }
  // Do not replace any checked-in images until all three conversions succeed.
  for (const { filename } of jobs) {
    renameSync(join(staging, filename), join(output, filename));
    console.log(`docs/chrome-web-store/${filename}: ${width}x${height}`);
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}
