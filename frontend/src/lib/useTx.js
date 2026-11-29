import { useState, useCallback } from "react";
import { reasonOf } from "./chain";

/** Tracks every transaction as pending -> confirmed | reverted. */
export function useTx() {
  const [txs, setTxs] = useState([]);
  const patch = (id, p) => setTxs((t) => t.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const run = useCallback(async (label, send) => {
    const id = crypto.randomUUID();
    setTxs((t) => [{ id, label, state: "pending", at: new Date().toLocaleTimeString() }, ...t].slice(0, 15));
    try {
      const tx = await send();
      patch(id, { hash: tx.hash });
      const receipt = await tx.wait();
      patch(id, receipt.status === 1 ? { state: "confirmed", gas: receipt.gasUsed.toString(), block: receipt.blockNumber } : { state: "reverted", error: "Transaction reverted" });
      return receipt.status === 1;
    } catch (e) {
      patch(id, { state: "reverted", error: reasonOf(e) });
      return false;
    }
  }, []);

  return { txs, run };
}
