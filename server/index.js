import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { cleanExpiredSessions } from './db.js';
import { seedDatabase } from './seed.js';
import { createApp } from './app.js';
import { cleanupStagedMedia } from './community-media.js';
import {expireDueAttempts} from './routes/assessments.js';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must explicitly identify the approved PostgreSQL database.');
const app = createApp();
const port = Number(process.env.PORT || 3002);
const here = path.dirname(fileURLToPath(import.meta.url));

if (process.env.NODE_ENV === 'production') {
  const dist = path.resolve(here,'..','frontend','dist');
  app.use(express.static(dist, { maxAge:'1h',etag:true }));
  app.use((req, res, next) => req.method === 'GET'
    ? res.sendFile(path.join(dist,'index.html'))
    : next());
}

if (process.env.NODE_ENV === 'production' && process.env.AI_CLUB_DEMO_MODE === '1') {
  throw new Error('Public demo mode is forbidden in production.');
}
await seedDatabase();
// Exactly one service owns scheduled work. During the FastAPI migration the
// default owner is FastAPI's worker; Express runs timers only when explicitly
// configured with JOBS_OWNER=express (e.g. the legacy-only test harness).
const jobsOwner = process.env.JOBS_OWNER || 'fastapi';
if (jobsOwner === 'express') {
  await cleanExpiredSessions();
  setInterval(() => cleanExpiredSessions().catch(error => console.error('Expired sessions cleanup failed.', error.message)), 60 * 60 * 1000).unref();
  await cleanupStagedMedia();
  await expireDueAttempts();
  let sweeping=false;setInterval(async()=>{if(sweeping)return;sweeping=true;try{await expireDueAttempts();}catch(e){console.error("Assessment expiry sweep failed:",e.message);}finally{sweeping=false;}},5000).unref();
  setInterval(() => cleanupStagedMedia().catch(error => console.error('Community cleanup failed.', error.message)), 15 * 60 * 1000).unref();
} else {
  console.log(`Scheduled jobs are owned by "${jobsOwner}"; Express timers are disabled.`);
}

// Public demo credentials must never be exposed beyond the local computer.
// Production sits behind Nginx on loopback; set HOST=0.0.0.0 only for LAN testing.
const listenHost = process.env.AI_CLUB_DEMO_MODE === '1' ? '127.0.0.1' : (process.env.HOST || '127.0.0.1');
app.listen(port,listenHost, () => {
  console.log(`AI Club CMS API running on http://${listenHost}:${port}`);
});
