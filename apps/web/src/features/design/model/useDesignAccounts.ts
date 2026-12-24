import { useEffect, useState } from "react";
import type { Actions } from "@/entities/yard";
import type { DesignAccount } from "@/shared/api";

export function useDesignAccounts(sessionId: string, actions: Actions) {
  const [rows, setRows] = useState<DesignAccount[] | null>(null);
  const [account, setAccount] = useState("");
  const [last, setLast] = useState<string | null>(null);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void actions.designAccounts(sessionId).then((r) => {
      if (!live) return;
      if ("error" in r) return setError(r.error);
      setRows(r.accounts);
      setLast(r.last);
      const usable = r.accounts.filter((a) => a.available !== false);
      setAccount(r.suggested ?? usable[0]?.account ?? "");
    });
    return () => {
      live = false;
    };
  }, [sessionId]);
  const usable = (rows ?? []).filter((a) => a.available !== false);
  return { rows, usable, account, setAccount, error, last, remember, setRemember };
}

export type Accounts = ReturnType<typeof useDesignAccounts>;
