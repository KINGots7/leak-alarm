import { useCallback, useEffect, useState } from "react";
import { getAlarm, listAllAlarms, type Alarm } from "@leak-alarm/client";
import { CONFIG } from "../config";

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function useAlarms() {
  const [alarms, setAlarms] = useState<Alarm[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setAlarms(await listAllAlarms(CONFIG));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { alarms, error, loading, reload };
}

export function useAlarm(id: string | undefined) {
  const [alarm, setAlarm] = useState<Alarm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!id || !/^\d+$/.test(id)) {
      setAlarm(null);
      if (id) setError("Invalid alarm id.");
      return;
    }
    setError(null);
    try {
      setAlarm(await getAlarm(CONFIG, BigInt(id)));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { alarm, error, reload, setAlarm };
}
