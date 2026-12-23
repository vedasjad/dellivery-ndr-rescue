import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Chat } from './Chat'
import { Console } from './Console'
import { Home } from './Home'
import './styles.css'

const [, page, token] = location.pathname.split('/')

createRoot(document.getElementById('root')!).render(
  <StrictMode>{page === 'c' && token ? <Chat token={token} /> : page === 'console' ? <Console /> : <Home />}</StrictMode>,
)
