/* eslint-disable no-undef */
import path from "path"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { helpPdfPlugin } from './build/help-pdf.mjs'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), helpPdfPlugin()],
  resolve: {
    alias: {
      // eslint-disable-next-line no-undef
      "@": path.resolve(__dirname, "./src"),
    },
  },
})
