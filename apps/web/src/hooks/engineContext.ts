import { createContext, useContext, useEffect, useState } from 'react';
import type { AskMethod, AskRequest, EngineAnswers } from '../bridge';
import type { UseTokizoraEngineResult } from './useTokizoraEngine';

/** The engine of this window, for parts that would otherwise need it passed through every level. */
export const EngineContext = createContext<UseTokizoraEngineResult | null>(null);

export function useEngine(): UseTokizoraEngineResult {
  const engine = useContext(EngineContext);
  if (!engine) {
    throw new Error('useEngine needs an EngineContext above it.');
  }
  return engine;
}

/**
 * The answer to a request, asked again whenever the calendar changes. Null while there is none, or
 * for a null request. Keep `request` to plain values: it is compared as text.
 */
export function useAnswer<M extends AskMethod>(request: AskRequest<M> | null): EngineAnswers[M] | null {
  const { ask, loading, revision } = useEngine();
  const [answer, setAnswer] = useState<EngineAnswers[M] | null>(null);
  const key = request ? JSON.stringify(request) : null;
  useEffect(() => {
    if (key === null || loading) {
      setAnswer(null);
      return undefined;
    }
    let stale = false;
    void ask(JSON.parse(key) as AskRequest<M>).then((next) => {
      if (!stale) {
        setAnswer(next);
      }
    });
    return () => {
      stale = true;
    };
  }, [ask, key, loading, revision]);
  return answer;
}
