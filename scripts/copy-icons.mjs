import { cp } from 'node:fs/promises';

await cp('icons', 'dist/icons', { recursive: true });
