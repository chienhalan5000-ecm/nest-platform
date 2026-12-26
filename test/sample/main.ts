import { start } from '@chienhalan5000-ecm/nest-platform/start'; // stays first
import { AppModule } from './app.module.js';
import { loadConfig } from './config.js';

await start(AppModule, loadConfig);
