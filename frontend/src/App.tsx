import { useEffect, useState } from 'react'
import reactLogo from './assets/react.svg'
import viteLogo from '/vite.svg'
import './App.css'

function App() {
  const [status, setStatus] = useState<string>('Loading...');

  useEffect(() => {
    fetch('http://localhost:8000/health')
      .then(async (r) => {
        if (!r.ok) {
          const text = await r.text();
          throw new Error(`HTTP ${r.status}: ${text}`);
        }
        return r.json();
      })
      .then((d) => setStatus(d.status))
      .catch((e) => setStatus(`Error: ${String(e.message ?? e)}`));
  }, []);

  return (
    <div style={{padding: 24}}>
      <h1>NY Bingo</h1>
      <p>Backend Status: {status}</p>
    </div>
  )
}

export default App
