import { registerProvider } from '@flue/runtime';
import { flue } from '@flue/runtime/routing';
import { Hono } from 'hono';

const opencodeProvider = {
  api: 'openai',
  baseUrl: 'https://opencode.ai/zen/v1',
} as const;

registerProvider(
  'opencode',
  process.env.OPENCODE_API_KEY ? { ...opencodeProvider, apiKey: process.env.OPENCODE_API_KEY } : opencodeProvider,
);

const app = new Hono();
app.route('/', flue());

export default app;
