import type { Request } from 'express';

export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

export function paginate(page: number, limit: number) {
  return { skip: (page - 1) * limit, limit };
}
