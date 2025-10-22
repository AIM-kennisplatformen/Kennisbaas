/* eslint-disable no-undef */
import path from "path"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      // eslint-disable-next-line no-undef
      "@": path.resolve(__dirname, "./src"),
    },
  },
})

console.log('VITE CONFIG __dirname:', __dirname);
console.log('Resolved alias @ ->', path.resolve(__dirname, './src')); // adjust path you think is correct

