import { useWalletSelection } from "./wallets";

/** Lets the person choose which installed wallet to use (shown only when more than one is detected). */
export function WalletPicker() {
  const { id, wallets, select } = useWalletSelection();
  if (wallets.length < 2) return null;
  return <select aria-label="Wallet" className="theme-select" value={id} onChange={(event) => select(event.target.value)}>
    {wallets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
  </select>;
}
