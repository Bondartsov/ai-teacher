import { StrictMode } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import '@uiw/react-md-editor/markdown-editor.css';
import 'highlight.js/styles/github-dark.css';
import './styles/index.css';
import './styles/meridian.css';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Не найден корневой элемент #root');
}

ReactDOM.createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
