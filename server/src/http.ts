// fetch with a timeout and errors that say which service answered what.

export class HttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface RequestOptions extends RequestInit {
  timeout?: number;
}

export async function request(url: string, what: string, options: RequestOptions = {}): Promise<Response> {
  const { timeout = 45_000, ...init } = options;
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  } catch (error) {
    const cause = (error as { cause?: { code?: string } })?.cause?.code;
    throw new Error(`${what} failed: ${cause || (error as Error).message}`);
  }
  if (!response.ok) {
    const body = (await response.text().catch(() => "")).slice(0, 200);
    throw new HttpError(`${what} answered ${response.status}${body ? `: ${body}` : ""}`, response.status);
  }
  return response;
}

export async function requestJson<T = unknown>(url: string, what: string, options?: RequestOptions): Promise<T> {
  return (await request(url, what, options)).json() as Promise<T>;
}
