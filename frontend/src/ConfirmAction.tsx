import { useEffect, useRef, type ReactNode } from "react";

export function ConfirmAction({ children, confirm, cancel, title = "Confirm transaction", confirmLabel = "Continue to wallet" }: { children: ReactNode; confirm: () => void; cancel: () => void; title?: string; confirmLabel?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); return () => dialog.current?.close(); }, []);
  return <dialog ref={dialog} className="confirm-dialog" aria-labelledby="confirm-title" onCancel={(event) => { event.preventDefault(); cancel(); }}>
    <h2 id="confirm-title">{title}</h2><p className="my-4">{children}</p>
    <div className="flex flex-wrap justify-end gap-2"><button className="secondary" autoFocus onClick={cancel}>Cancel</button><button className="primary" onClick={confirm}>{confirmLabel}</button></div>
  </dialog>;
}
