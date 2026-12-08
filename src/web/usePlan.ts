import { useCallback, useEffect, useState } from "react";
import { computePlan, type Plan, type PlanInput } from "../shared/planner";
import { apiGet } from "./api";
import { syncLowPrices, syncPrintings } from "./deckSync";

/** Aggiorna le stampe mancanti, poi carica i dati e calcola carte mancanti e piano. */
export function usePlan() {
  const [input, setInput] = useState<PlanInput | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [sync, setSync] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setError(null);
    try {
      await syncPrintings((done, total, name) =>
        setSync(done < total ? `Aggiorno le stampe: ${done + 1}/${total} · ${name}` : null),
      );
    } catch (e) {
      setSync(null);
      setError(`Stampe non aggiornate (${(e as Error).message}): uso i dati già salvati.`);
    }
    try {
      await syncLowPrices(setSync);
    } catch (e) {
      setSync(null);
      setError(`Prezzi minimi non aggiornati (${(e as Error).message}): dove mancano uso il trend.`);
    }
    try {
      const data = await apiGet<PlanInput>("/api/plan/data");
      setInput(data);
      setPlan(computePlan(data));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => void reload(), [reload]);
  return { input, plan, sync, error, reload };
}
