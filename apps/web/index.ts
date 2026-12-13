import { registerRootComponent } from 'expo';
import App from './App';
import { isTauriRuntime } from './src/bridge';

registerRootComponent(App);

// Lets the web app open without a connection. The desktop app has its files on disk already.
if (process.env.NODE_ENV === 'production' && !isTauriRuntime() && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}
