import { copyFile } from 'node:fs/promises';

for (const node of ['GnoPulse', 'GnoPulseTrigger']) {
  await copyFile('nodes/gnopulse.svg', `dist/nodes/${node}/gnopulse.svg`);
}
