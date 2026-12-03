import { useEffect, useRef, type ReactNode } from "react";

export function ConfirmAction({ children, confirm, cancel }: { children: ReactNode; confirm: () => void; cancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); return () => dialog.current?.close(); }, []);
  return <dialog ref={dialog} className="confirm-dialog" aria-labelledby="confirm-title" onCancel={(event) => { event.preventDefault(); cancel(); }}>
    <h2 id="confirm-title">Confirm transaction</h2><p className="my-4">{children}</p>
    <div className="flex flex-wrap justify-end gap-2"><button className="secondary" autoFocus onClick={cancel}>Cancel</button><button className="primary" onClick={confirm}>Continue to wallet</button></div>
  </dialog>;
}
