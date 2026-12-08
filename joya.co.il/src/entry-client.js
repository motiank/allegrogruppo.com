import { hydrateRoot } from 'react-dom/client';
import App from './App.js';

const state = window.__JOYA__;
if (state) {
  hydrateRoot(document.getElementById('root'), <App page={state.page} props={state.props} />);
}
