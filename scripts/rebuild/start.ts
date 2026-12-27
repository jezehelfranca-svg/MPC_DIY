import 'dotenv/config';
process.env.MPC_LOCAL_ONLY='1';
process.env.NODE_ENV='production';
process.env.PORT ||= '4318';
await import('../../server.ts');
