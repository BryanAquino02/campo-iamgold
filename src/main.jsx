import { createRoot } from 'react-dom/client';
import App from './App';
import { sincronizar } from './db';

createRoot(document.getElementById('root')).render(<App />);
sincronizar();
