import { execSync } from 'node:child_process';
import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';

/** The commit being built, with a '+' if there are changes on top of it. */
function build(): string {
  try {
    const git = (args: string) => execSync(`git ${args}`, { encoding: 'utf8' }).trim();
    return git('rev-parse --short HEAD') + (git('status --porcelain') ? '+' : '');
  } catch {
    return 'unknown';
  }
}

export default defineConfig({
  define: { __BUILD__: JSON.stringify(build()) },
  plugins: [preact()],
  base: './',
  build: { chunkSizeWarningLimit: 1500 },
});
