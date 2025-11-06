# Flow Project

PoC door Robert H. voor React, Vite, Tailwind, Shadcn/ui, React Flow en TypeDB

Three branches can be of interest:
* **main** - PoC for DEMAND Kennisbaas
* **no-wiki** - Same PoC, but without the wiki-part. Possibly more useful for Kennisplatformen/Studio
* **test-backend** - Contains a python backend for testing the studio frontend

## Main Application

The primary application is located in the [`my-react-flow-app`](my-react-flow-app/) directory. This is an interactive knowledge graph visualization tool built with React Flow.

### Getting Started

To run the React Flow application:

```bash
cd my-react-flow-app
npm install
npm run dev
```

The application will start on `http://localhost:5173` (or the next available port).

### Available Commands

- `npm run dev` - Start the development server
- `npm run build` - Build for production
- `npm run preview` - Preview the production build
- `npm run lint` - Run ESLint

## Project Structure

### my-react-flow-app/

The main React Flow application featuring an interactive graph visualization interface. Built with modern web technologies including React 19, Vite, Tailwind CSS, and Shadcn/ui components. The app visualizes knowledge graphs with custom nodes, supports markdown editing, and includes animated layouts using Cytoscape algorithms. It can load wiki-style data and render it as an interactive network graph.

### knowledge-graph/

A collection of sample knowledge graph data in markdown format. Contains wiki-style pages for fictional musicians, bands, albums, instruments, and genres. This data serves as example content for the visualization app, demonstrating how entities and relationships can be structured and displayed. The schema and example data files provide templates for creating additional knowledge graph content.

### demo-webapp/

A TypeScript-based demo web application built with React and Vite. This appears to be an earlier or alternative implementation exploring similar concepts to the main app. It includes its own service layer and component architecture, possibly serving as a testing ground for different approaches to the visualization problem.

### typedb/

TypeDB integration scripts and schema files for a movie database. Contains JSON data files for nodes and relations, a TypeQL schema definition, and a loader script to populate a TypeDB instance. This demonstrates how graph data can be stored in and queried from a graph database, providing a more scalable backend option for the knowledge graph visualization.
