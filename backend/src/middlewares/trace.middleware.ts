import { Request, Response, NextFunction } from 'express';
import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';

const traceStorage = new AsyncLocalStorage<{ traceId: string }>();

interface MetricsState {
  startedAt: string;
  totalRequests: number;
  errorRequests: number;
  totalLatencyMs: number;
  byStatus: Record<string, number>;
  recentTraces: Array<{
    traceId: string;
    method: string;
    path: string;
    status: number;
    durationMs: number;
    timestamp: string;
  }>;
}

const metrics: MetricsState = {
  startedAt: new Date().toISOString(),
  totalRequests: 0,
  errorRequests: 0,
  totalLatencyMs: 0,
  byStatus: {},
  recentTraces: [],
};

export function getCurrentTraceId(): string | undefined {
  return traceStorage.getStore()?.traceId;
}

export function getSystemMetrics() {
  const avgLatencyMs =
    metrics.totalRequests > 0
      ? Number((metrics.totalLatencyMs / metrics.totalRequests).toFixed(2))
      : 0;
  return {
    nodeId: process.env.NODE_ID || 'node-default',
    siteId: process.env.SITE_ID || 'SITE_CENTRAL',
    startedAt: metrics.startedAt,
    uptimeSec: Math.round(process.uptime()),
    memoryMB: {
      rss: Math.round(process.memoryUsage().rss / 1024 / 1024),
      heapUsed: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    },
    http: {
      totalRequests: metrics.totalRequests,
      errorRequests: metrics.errorRequests,
      avgLatencyMs,
      byStatus: metrics.byStatus,
    },
    recentTraces: metrics.recentTraces.slice(0, 15),
  };
}

export const traceAndMetricsMiddleware = (req: Request, res: Response, next: NextFunction) => {
  const incomingTraceId = req.headers['x-trace-id'];
  const traceId =
    typeof incomingTraceId === 'string' && incomingTraceId.trim()
      ? incomingTraceId.trim()
      : `tr-${randomUUID().slice(0, 12)}`;

  res.setHeader('X-Trace-Id', traceId);
  const startNs = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
    metrics.totalRequests += 1;
    metrics.totalLatencyMs += durationMs;
    if (res.statusCode >= 400) metrics.errorRequests += 1;
    const statusKey = String(res.statusCode);
    metrics.byStatus[statusKey] = (metrics.byStatus[statusKey] || 0) + 1;

    metrics.recentTraces.unshift({
      traceId,
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      durationMs: Number(durationMs.toFixed(1)),
      timestamp: new Date().toISOString(),
    });
    if (metrics.recentTraces.length > 30) metrics.recentTraces.pop();
  });

  traceStorage.run({ traceId }, () => next());
};
