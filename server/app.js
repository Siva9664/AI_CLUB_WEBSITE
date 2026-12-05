import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { ZodError } from 'zod';
import authRoutes from './routes/auth.js';
import publicRoutes from './routes/public.js';
import adminRoutes from './routes/admin.js';
import studentRoutes from './routes/students.js';
import memberRoutes from './routes/members.js';
import assessmentRoutes from './routes/assessments.js';
import analyticsRoutes from './routes/analytics.js';
import communityRoutes from './routes/community.js';
import communityModerationRoutes from './routes/community-moderation.js';
import { csrfProtection } from './csrf.js';
import notificationRoutes from './routes/notifications.js';
import { publicNewsRouter,adminNewsRouter } from './news/routes.js';
import { schedulerNewsRouter } from './news/scheduler.js';
import fileRoutes from './routes/files.js';
import { queryOne } from './db.js';


export function createApp() {
  const app = express();
  const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || 'http://127.0.0.1:5174,http://localhost:5174')
    .split(',').map(value => value.trim()).filter(Boolean));

  app.set('trust proxy',1);
  app.use(helmet({
    crossOriginResourcePolicy:{ policy:'same-site' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        connectSrc: ["'self'", 'https:', 'wss:'],
        fontSrc: ["'self'", 'data:', 'https:'],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        mediaSrc: ["'self'", 'blob:', 'https:'],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https:'],
        upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null,
      },
    },
  }));
  // Many students share one campus NAT address: reads get a generous budget,
  // state-changing requests a much smaller one. Login, access-code and upload
  // routes apply their own stricter limiters on top of these.
  const readMethods=new Set(['GET','HEAD','OPTIONS']);
  app.use(rateLimit({
    windowMs:60 * 1000,
    limit:Number(process.env.RATE_LIMIT_READ_PER_MIN || 1200),
    standardHeaders:'draft-8',
    legacyHeaders:false,
    skip:req => !readMethods.has(req.method),
  }));
  app.use(rateLimit({
    windowMs:60 * 1000,
    limit:Number(process.env.RATE_LIMIT_WRITE_PER_MIN || 300),
    standardHeaders:'draft-8',
    legacyHeaders:false,
    skip:req => readMethods.has(req.method),
  }));
  app.use(express.json({ limit:'2mb' }));
  app.use(express.urlencoded({ extended:false,limit:'2mb' }));
  app.use(cookieParser());

  // Disposable login preview: uploaded files would be lost on the free instance's ephemeral disk.
  if (process.env.AI_CLUB_PREVIEW_MODE === '1') {
    app.use((req,res,next) => {
      if (['POST','PUT','PATCH'].includes(req.method) &&
          /^multipart\/form-data\b/i.test(req.get('content-type') || '')) {
        return res.status(503).json({ error:'File uploads are disabled in the temporary login preview.' });
      }
      next();
    });
  }

  app.use((req,res,next) => {
    if (!['POST','PUT','PATCH','DELETE'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (!origin || allowedOrigins.has(origin)) return next();
    if (process.env.NODE_ENV === 'production' && origin === `${req.protocol}://${req.get('host')}`) return next();
    return res.status(403).json({ error:'Request origin is not allowed.',code:'ORIGIN_DENIED' });
  });
  app.use('/api/internal/news',schedulerNewsRouter);
  app.use(csrfProtection);

  app.get('/api/health',(req,res) => res.json({ status:'ok',time:new Date().toISOString() }));
  app.get('/api/health/live',(req,res) => res.json({ status:'ok',service:'ai-club-web',time:new Date().toISOString() }));
  app.get('/api/health/ready',async(req,res) => {
    try {
      await queryOne('SELECT 1 AS ready');
      res.json({status:'ready',database:'available',time:new Date().toISOString()});
    } catch {
      res.status(503).json({status:'not_ready',database:'unavailable'});
    }
  });
  app.get('/api/v1/ping',(req,res) => res.json({ping:'pong',service:'ai-club-web'}));
  app.use('/api/auth',authRoutes);
  app.use('/api/notifications',notificationRoutes);
  app.use('/api/public',publicRoutes);
  app.use('/api/public/news',publicNewsRouter);
  app.use('/api/admin/news',adminNewsRouter);
  app.use('/api/community',communityRoutes);
  app.use('/api/admin/community',communityModerationRoutes);
  app.use('/api/admin',adminRoutes);
  app.use('/api/students',studentRoutes);
  app.use('/api/members',memberRoutes);
  app.use('/api/assessments',assessmentRoutes);
  app.use('/api/analytics',analyticsRoutes);
  app.use('/api',fileRoutes);
  app.use('/api',(req,res) => res.status(404).json({ error:'API endpoint not found.' }));


  app.use((error,req,res,next) => {
    if (error.code === 'COMMUNITY_ERROR' || error.code === 'DISCUSSION_LOCKED' || error.code === 'INVALID_COMMUNITY_IMAGE') {
      return res.status(error.status || 400).json({error:error.message,code:error.code});
    }
    if (res.headersSent) return next(error);
    if (error instanceof ZodError) {
      return res.status(400).json({ error:'Invalid request.',issues:error.issues });
    }
    if (error?.message === 'Unsupported file type.') return res.status(400).json({ error:error.message });
    console.error(error);
    return res.status(500).json({ error:process.env.NODE_ENV === 'production' ? 'The server could not complete the request.' : error.message });
  });
  return app;
}
