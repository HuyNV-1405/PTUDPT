import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import apiRoutes from './routes';
import { errorHandler } from './middlewares/error.middleware';
import { traceAndMetricsMiddleware } from './middlewares/trace.middleware';
import { getActiveDbInfo, refreshDbTopology } from './config/prisma';

dotenv.config();

export const createApp = (): Application => {
  const app = express();

  // Middlewares
  app.use(
    cors({
      origin: true,
      credentials: true,
      exposedHeaders: ['X-Node-Name', 'X-Site-Id', 'X-Site-Name', 'X-Load-Balancer', 'X-Trace-Id', 'X-Db-Node', 'X-Db-Role'],
    })
  );
  app.use(traceAndMetricsMiddleware);
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Middleware gắn định danh Node, Site và Database đang phục vụ vào header phản hồi
  app.use(async (req: Request, res: Response, next) => {
    if (getActiveDbInfo().role !== 'PRIMARY') {
      await refreshDbTopology(false);
    }

    const applyIdentityHeaders = () => {
      if (res.headersSent) return;
      const dbInfo = getActiveDbInfo();
      res.setHeader('X-Node-Name', process.env.NODE_ID || 'node-default');
      res.setHeader('X-Site-Id', process.env.SITE_ID || 'SITE_CENTRAL');
      res.setHeader('X-Site-Name', encodeURIComponent(process.env.SITE_NAME || 'Trụ sở chính'));
      res.setHeader('X-Db-Node', dbInfo.node);
      res.setHeader('X-Db-Role', dbInfo.role);
    };

    applyIdentityHeaders();

    const originalJson = res.json.bind(res);
    res.json = ((body?: any) => {
      applyIdentityHeaders();
      return originalJson(body);
    }) as typeof res.json;

    const originalSend = res.send.bind(res);
    res.send = ((body?: any) => {
      applyIdentityHeaders();
      return originalSend(body);
    }) as typeof res.send;

    next();
  });

  // Healthcheck endpoint
  app.get('/api/health', (req: Request, res: Response) => {
    res.json({
      status: 'OK',
      siteId: process.env.SITE_ID || 'SITE_CENTRAL',
      siteName: process.env.SITE_NAME || 'Trụ sở chính - Báo cáo tổng hợp',
      nodeId: process.env.NODE_ID || 'central_app_1',
      database: getActiveDbInfo(),
      timestamp: new Date().toISOString(),
      service: 'Warehouse Management System (WMS) Distributed Node',
      version: '2.0.0-distributed',
    });
  });

  // RESTful API Routes
  app.use('/api', apiRoutes);

  // Global Error Handler
  app.use(errorHandler);

  return app;
};
