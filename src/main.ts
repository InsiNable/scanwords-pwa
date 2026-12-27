import './styles/main.css';
import { ScanwordApp } from './ui/App';

const root = document.getElementById('app');
if (root) {
  new ScanwordApp(root);
}
