import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { modelSpec } from './localSemanticIndex.mjs';

const [directory] = process.argv.slice(2);
if (!directory) throw new Error('Pass an explicit model workspace');
const hash = data => createHash('sha256').update(data).digest('hex');
for (const [name, expected] of Object.entries(modelSpec.files)) {
  const target = join(resolve(directory), 'model', name);
  const present = await readFile(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (present && hash(present) === expected) continue;
  const url = new URL('https://huggingface.co/' + modelSpec.repository + '/resolve/' + modelSpec.revision + '/' + name);
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error('Model download failed: ' + response.status + ' ' + name);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (hash(bytes) !== expected) throw new Error('Checksum mismatch: ' + name);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}
