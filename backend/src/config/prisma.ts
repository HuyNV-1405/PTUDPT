import { PrismaClient } from '@prisma/client';
import net from 'net';

export type DbRole = 'PRIMARY' | 'READONLY_STANDBY' | 'PROMOTED_PRIMARY' | 'DISCONNECTED';

export interface ActiveDbInfo {
  node: string;
  role: DbRole;
  isFailover: boolean;
  primaryNode: string;
  replicaNode: string | null;
}

function withConnectTimeout(url?: string): string | undefined {
  if (!url) return url;
  if (url.includes('connect_timeout=')) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}connect_timeout=2`;
}

const primaryUrl = withConnectTimeout(process.env.DATABASE_URL);
const replicaUrl = withConnectTimeout(process.env.DATABASE_REPLICA_URL);

const primaryDbName = process.env.DB_PRIMARY_NAME || 'db_primary';
const replicaDbName = process.env.DB_REPLICA_NAME || 'db_replica';

const logLevels: Array<'query' | 'info' | 'warn' | 'error'> =
  process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'];

declare global {
  // eslint-disable-next-line no-var
  var __wmsPrimaryPrisma: PrismaClient | undefined;
  // eslint-disable-next-line no-var
  var __wmsReplicaPrisma: PrismaClient | undefined;
}

const primaryClient =
  global.__wmsPrimaryPrisma ||
  new PrismaClient({
    ...(primaryUrl ? { datasources: { db: { url: primaryUrl } } } : {}),
    log: logLevels,
  });

const replicaClient =
  replicaUrl
    ? global.__wmsReplicaPrisma ||
      new PrismaClient({
        datasources: { db: { url: replicaUrl } },
        log: logLevels,
      })
    : null;

if (process.env.NODE_ENV !== 'production') {
  global.__wmsPrimaryPrisma = primaryClient;
  if (replicaClient) global.__wmsReplicaPrisma = replicaClient;
}

let activeTarget: 'PRIMARY' | 'REPLICA' = 'PRIMARY';
let currentDbRole: DbRole = 'PRIMARY';
let lastProbeAt = 0;
let probePromise: Promise<void> | null = null;

function isConnectionError(err: any): boolean {
  const code = String(err?.code || err?.errorCode || '');
  if (['P1001', 'P1002', 'P1008', 'P1017'].includes(code)) return true;
  const msg = String(err?.message || '');
  return /Can't reach database server|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|Connection terminated|Server has closed the connection|socket/i.test(
    msg
  );
}

function isReadOnlyError(err: any): boolean {
  const code = String(err?.code || err?.meta?.code || '');
  if (code === '25006') return true;
  const msg = String(err?.message || '');
  return /read-only transaction|cannot execute .* in a read-only/i.test(msg);
}

function parseHostPort(url?: string): { host: string; port: number } | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return {
      host: parsed.hostname,
      port: Number(parsed.port || 5432),
    };
  } catch {
    return null;
  }
}

function checkTcpAlive(url?: string, timeoutMs = 2500): Promise<'UP' | 'REFUSED' | 'TIMEOUT'> {
  const target = parseHostPort(url);
  if (!target) return Promise.resolve('REFUSED');
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: target.host, port: target.port });
    let settled = false;
    const finish = (status: 'UP' | 'REFUSED' | 'TIMEOUT') => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(status);
    };
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish('UP'));
    socket.on('timeout', () => finish('TIMEOUT'));
    socket.on('error', () => finish('REFUSED'));
  });
}

async function probeNode(client: PrismaClient, url?: string): Promise<'WRITABLE' | 'READONLY' | 'DOWN'> {
  let tcpStatus = await checkTcpAlive(url, 2500);
  if (tcpStatus === 'TIMEOUT') {
    tcpStatus = await checkTcpAlive(url, 2500);
  }
  if (tcpStatus !== 'UP') return 'DOWN';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rows = await client.$queryRawUnsafe<Array<{ in_recovery: boolean }>>(
        'SELECT pg_is_in_recovery() AS in_recovery'
      );
      return rows?.[0]?.in_recovery ? 'READONLY' : 'WRITABLE';
    } catch {
      if (attempt === 1) return 'DOWN';
    }
  }
  return 'DOWN';
}

export async function refreshDbTopology(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastProbeAt < 1200) {
    return;
  }
  if (probePromise) {
    return probePromise;
  }

  probePromise = (async () => {
    try {
      const prevRole = currentDbRole;
      const primaryState = await probeNode(primaryClient, primaryUrl);
      if (primaryState === 'WRITABLE') {
        activeTarget = 'PRIMARY';
        currentDbRole = 'PRIMARY';
      } else if (replicaClient) {
        const replicaState = await probeNode(replicaClient, replicaUrl);
        if (replicaState === 'WRITABLE') {
          activeTarget = 'REPLICA';
          currentDbRole = 'PROMOTED_PRIMARY';
        } else if (replicaState === 'READONLY') {
          activeTarget = 'REPLICA';
          currentDbRole = 'READONLY_STANDBY';
        } else {
          currentDbRole = 'DISCONNECTED';
        }
      } else {
        currentDbRole = 'DISCONNECTED';
      }

      if (prevRole !== currentDbRole) {
        console.warn(
          `🗄️ [DB-TOPOLOGY] Trạng thái DB chuyển từ ${prevRole} -> ${currentDbRole} (node=${getActiveDbInfo().node})`
        );
      }
      lastProbeAt = Date.now();
    } finally {
      probePromise = null;
    }
  })();

  return probePromise;
}

// Kiểm tra định kỳ trạng thái Primary / Replica để UI cập nhật kịp thời khi promote hoặc khôi phục
if (replicaClient) {
  const timer = setInterval(() => {
    void refreshDbTopology(true);
  }, 2500);
  timer.unref();
}

export function getActiveDbInfo(): ActiveDbInfo {
  const node = currentDbRole === 'PRIMARY' ? primaryDbName : replicaDbName;
  return {
    node,
    role: currentDbRole,
    isFailover: activeTarget === 'REPLICA',
    primaryNode: primaryDbName,
    replicaNode: replicaClient ? replicaDbName : null,
  };
}

export function isDbWritable(): boolean {
  return currentDbRole === 'PRIMARY' || currentDbRole === 'PROMOTED_PRIMARY';
}

function getCurrentClient(): PrismaClient {
  return activeTarget === 'REPLICA' && replicaClient ? replicaClient : primaryClient;
}

function buildStandbyWriteError(): Error & { statusCode?: number } {
  const err: Error & { statusCode?: number } = new Error(
    `Primary DB (${primaryDbName}) đang ngừng hoạt động và ${replicaDbName} đang ở chế độ Read-Only Standby. Hãy chạy lệnh promote Replica để mở quyền ghi!`
  );
  err.statusCode = 503;
  return err;
}

function buildDisconnectedError(): Error & { statusCode?: number } {
  const err: Error & { statusCode?: number } = new Error(
    `Không thể kết nối tới CSDL (${primaryDbName}${replicaClient ? ` / ${replicaDbName}` : ''}).`
  );
  err.statusCode = 503;
  return err;
}

async function executeWithFailover<T>(invoke: (client: PrismaClient) => Promise<T>): Promise<T> {
  const targetBefore = activeTarget;
  try {
    return await invoke(getCurrentClient());
  } catch (err: any) {
    if (isConnectionError(err)) {
      await refreshDbTopology(true);
      if (activeTarget !== targetBefore) {
        try {
          return await invoke(getCurrentClient());
        } catch (retryErr: any) {
          if (isReadOnlyError(retryErr)) {
            await refreshDbTopology(true);
            if (currentDbRole === 'PROMOTED_PRIMARY' && replicaClient) {
              return await invoke(replicaClient);
            }
            throw buildStandbyWriteError();
          }
          if (isConnectionError(retryErr)) {
            throw buildDisconnectedError();
          }
          throw retryErr;
        }
      }
      if (currentDbRole === 'DISCONNECTED') {
        throw buildDisconnectedError();
      }
    }

    if (isReadOnlyError(err)) {
      await refreshDbTopology(true);
      if (currentDbRole === 'PROMOTED_PRIMARY' && replicaClient) {
        return await invoke(replicaClient);
      }
      throw buildStandbyWriteError();
    }

    throw err;
  }
}

const modelProxyCache = new Map<string | symbol, any>();

const passthroughMethods = new Set<string | symbol>([
  '$disconnect',
  '$on',
  '$use',
  '$extends',
]);

const retryableDollarMethods = new Set<string | symbol>([
  '$transaction',
  '$queryRaw',
  '$queryRawUnsafe',
  '$executeRaw',
  '$executeRawUnsafe',
]);

export const prisma: PrismaClient = new Proxy(primaryClient, {
  get(_target, prop) {
    if (prop === '$connect') {
      return async () => {
        await refreshDbTopology(true);
        return getCurrentClient().$connect();
      };
    }

    if (retryableDollarMethods.has(prop)) {
      return (...args: any[]) =>
        executeWithFailover((client) => (client as any)[prop](...args));
    }

    if (passthroughMethods.has(prop) || typeof prop === 'symbol') {
      const val = (getCurrentClient() as any)[prop];
      return typeof val === 'function' ? val.bind(getCurrentClient()) : val;
    }

    if (!modelProxyCache.has(prop)) {
      const modelDelegateProxy = new Proxy(
        {},
        {
          get(__target, methodProp) {
            return (...args: any[]) =>
              executeWithFailover((client) => {
                const delegate = (client as any)[prop];
                const fn = delegate?.[methodProp];
                if (typeof fn !== 'function') {
                  return fn;
                }
                return fn.apply(delegate, args);
              });
          },
        }
      );
      modelProxyCache.set(prop, modelDelegateProxy);
    }

    return modelProxyCache.get(prop);
  },
});

export default prisma;
