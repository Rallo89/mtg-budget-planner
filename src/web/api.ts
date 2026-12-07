async function send<T>(method: string, path: string, data?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  });
  const body = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Errore ${res.status}`);
  return body;
}

export const apiGet = <T,>(path: string) => send<T>("GET", path);
export const apiPost = <T,>(path: string, data: unknown) => send<T>("POST", path, data);
export const apiPut = <T,>(path: string, data: unknown) => send<T>("PUT", path, data);
export const apiPatch = <T,>(path: string, data: unknown) => send<T>("PATCH", path, data);
export const apiDelete = <T,>(path: string) => send<T>("DELETE", path);
