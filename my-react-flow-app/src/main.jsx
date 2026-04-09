import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@xyflow/react/dist/style.css'
import './index.css'
import App from './App.jsx'
import knowledgeGraphData from '../../knowledge-graph/example-data.json'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App initialData={knowledgeGraphData} />
  </StrictMode>
)
