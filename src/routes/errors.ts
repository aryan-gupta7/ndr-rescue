import { config } from "../config.ts";
export class HttpError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}
/** The browser's id for one message. Anything odd is ignored. */
export const clientId = (v: unknown) => (typeof v === "string" && /^[\w-]{8,64}$/.test(v) ? v : null);
export const bad = (status: number, code: string, message: string) => new HttpError(status, code, message);

/** The visitor's address, for the login and demo limits. */
export const visitor = (req: { ip: string; headers: Record<string, unknown> }): string => {
  const h = config.ipHeader && req.headers[config.ipHeader];
  return typeof h === "string" && h ? h : req.ip;
};
