import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'

// Start the mock API first, so the very first request is already intercepted.
// Only when VITE_MOCK_API=true. Never set it for a production deployment.
async function enableMocking() {
  if (import.meta.env.VITE_MOCK_API !== 'true') return
  const { worker } = await import('./mocks/browser.ts')
  await worker.start({ onUnhandledFrame: 'bypass' }) // Supabase and MQTT traffic passes through untouched
}

enableMocking().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  )
})