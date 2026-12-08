import { useCallback, useEffect, useRef, useState } from "react";

// Loads something for a page and keeps the newest answer if the page changes quickly.
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const call = ++latest.current;
    setError(null);
    load().then(
      (value) => { if (call === latest.current) setData(value); },
      (e: Error) => { if (call === latest.current) setError(e.message || "Something went wrong"); },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, error, reload, setData };
}

export function useTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · Lodestar` : "Lodestar";
  }, [title]);
}
