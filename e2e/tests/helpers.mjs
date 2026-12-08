import postgres from 'postgres';

export const db = () => postgres(process.env.E2E_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/e2e', { onnotice: () => {}, max: 2 });
export const WEB = 'http://localhost:3100';
export const SITE = 'http://localhost:3101';
export const WEB_NO_DB = 'http://localhost:3102';
