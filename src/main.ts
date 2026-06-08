import { createApp } from 'vue';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import MainApp from './MainApp.vue';
import AssistantWidget from './components/AssistantWidget.vue';
import RangePickerOverlay from './components/RangePickerOverlay.vue';

async function bootstrap() {
  const label = (await getCurrentWebviewWindow()).label;

  if (label === 'assistant') {
    await import('./assistant.css');
    createApp(AssistantWidget).mount('#app');
    return;
  }

  if (label === 'range-picker') {
    await import('./range-picker.css');
    createApp(RangePickerOverlay).mount('#app');
    return;
  }

  await import('./style.css');
  await import('./desktop-extras.css');
  createApp(MainApp).mount('#app');
}

void bootstrap();
