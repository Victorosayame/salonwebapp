import { useCallback, useEffect, useRef, useState } from "react";
import { AuthError, authRequest } from "./api";

export type PageResult<T> = { items: T[]; nextCursor: string | null };

export function useRecords<T, P extends PageResult<T>>(
  path: `/${string}`,
  expire: () => void,
) {
  const [data, setData] = useState<P>();
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const active = useRef<AbortController | null>(null);
  const load = useCallback(
    async (cursor?: string) => {
      active.current?.abort();
      const request = new AbortController();
      active.current = request;
      setError(undefined);
      setLoading(true);
      try {
        const result = await authRequest<P>(
          cursor
            ? `${path}${path.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(cursor)}`
            : path,
          { signal: request.signal },
        );
        if (!request.signal.aborted) {
          setData((previous) =>
            cursor && previous
              ? { ...result, items: [...previous.items, ...result.items] }
              : result,
          );
        }
      } catch (reason) {
        if (!request.signal.aborted) {
          if (reason instanceof AuthError && reason.status === 401) expire();
          else setError(reason);
        }
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    },
    [path, expire],
  );
  useEffect(() => {
    const frame = requestAnimationFrame(() => void load());
    return () => {
      cancelAnimationFrame(frame);
      active.current?.abort();
    };
  }, [load]);
  return { data, error, loading, load };
}
