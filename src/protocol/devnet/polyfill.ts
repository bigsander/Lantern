// Anchor and a few of its dependencies expect Node's global Buffer. Imported first by backend.ts.
import { Buffer } from 'buffer';

const g = globalThis as { Buffer?: typeof Buffer };
g.Buffer ??= Buffer;
