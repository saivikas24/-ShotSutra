import { BrowserRouter } from 'react-router';
import { AppShell } from './components/layout/AppShell';
import { AppRoutes } from './routes/AppRoutes';
import { AuthProvider } from './auth/AuthContext';

export default function App() {
  return <BrowserRouter><AuthProvider><AppShell><AppRoutes /></AppShell></AuthProvider></BrowserRouter>;
}