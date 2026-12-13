import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';

import viteConfig from './vite.config.js';

export default mergeConfig(viteConfig, defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/unit/**/*.test.{js,jsx}'],
        },
      },
      {
        extends: true,
        optimizeDeps: {
          include: [
            '@hocuspocus/provider',
            '@amiceli/vitest-cucumber/browser',
            '@lexical/code',
            '@lexical/link',
            '@lexical/list',
            '@lexical/markdown',
            '@lexical/react/LexicalClickableLinkPlugin',
            '@lexical/react/LexicalComposer',
            '@lexical/react/LexicalComposerContext',
            '@lexical/react/LexicalContentEditable',
            '@lexical/react/LexicalErrorBoundary',
            '@lexical/react/LexicalMarkdownShortcutPlugin',
            '@lexical/react/LexicalRichTextPlugin',
            '@lexical/rich-text',
            '@lexical/selection',
            '@lexical/yjs',
            '@radix-ui/react-label',
            '@radix-ui/react-menubar',
            '@radix-ui/react-popover',
            '@radix-ui/react-tooltip',
            '@xyflow/react',
            'fuzzysort',
            'jotai',
            'jotai-family',
            'cmdk',
            'cytoscape',
            'cytoscape-avsdf',
            'cytoscape-cola',
            'cytoscape-fcose',
            'jotai/utils',
            'lexical',
            'lib0/buffer',
            'lib0/random',
            'lucide-react',
            'motion/react',
            'react',
            'react-dom',
            'react-dom/client',
            'react-router-dom',
            'yaml',
            'yjs',
            'vitest-browser-react/pure',
          ],
        },
        test: {
          name: 'component',
          include: ['tests/component/**/*.browser.test.{js,jsx}'],
          fileParallelism: false,
          setupFiles: ['./tests/component/setup.js'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
}));
