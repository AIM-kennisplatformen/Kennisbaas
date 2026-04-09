/* eslint-disable no-undef */
import fs from "fs"
import path from "path"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Vite plugin to serve the knowledge-graph directory from the project root
 * as static files under /knowledge-graph/*.
 */
function serveKnowledgeGraph() {
  const knowledgeGraphRoot = path.resolve(__dirname, '..', 'knowledge-graph');

  return {
    name: 'serve-knowledge-graph',
    configureServer(server) {
      server.middlewares.use('/knowledge-graph', (req, res, next) => {
        const decodedUrl = decodeURIComponent(req.url || '/');
        const filePath = path.join(knowledgeGraphRoot, decodedUrl);

        // Prevent directory traversal
        if (!filePath.startsWith(knowledgeGraphRoot)) {
          return next();
        }

        try {
          if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            const content = fs.readFileSync(filePath, 'utf-8');
            res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
            res.end(content);
          } else {
            next();
          }
        } catch {
          next();
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), serveKnowledgeGraph()],
  resolve: {
    alias: {
      // eslint-disable-next-line no-undef
      "@": path.resolve(__dirname, "./src"),
    },
  },
})

