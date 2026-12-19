import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal';
import type { PhantomApprovalRequest, PhantomDeeplinkAdapter } from './phantomDeeplink';

/**
 * iPhone/iPad with Phantom's link: the step between Lantern and the Phantom app. iOS only opens an app
 * from a tap, so Phantom opens from this button rather than by itself. Stays up, waiting, until Phantom
 * answers (in this tab or another) or the person cancels.
 */
export function PhantomApproval({ adapter }: { adapter: PhantomDeeplinkAdapter }) {
  const [req, setReq] = useState<PhantomApprovalRequest | null>(null);
  const [opened, setOpened] = useState(false);
  useEffect(() => adapter.onApproval((r) => {
    setReq(r);
    setOpened(!!r?.opened);
  }), [adapter]);
  if (!req) return null;
  const connect = req.kind === 'connect';
  return (
    <Modal title={connect ? 'Connect with Phantom' : 'Approve in Phantom'} onClose={() => adapter.cancelApproval()}>
      <p className="modal-text">
        {connect
          ? 'Phantom opens to approve the connection, then brings you back to Lantern in this browser.'
          : <>{req.label ? <><b>{req.label}</b> is ready to sign. </> : 'Your transaction is ready to sign. '}Phantom opens so you can check and approve it, then brings you back to Lantern, which sends it to Solana.</>}
      </p>
      <a className="btn btn-primary btn-block btn-lg" href={req.url} onClick={() => setOpened(true)}>
        {opened ? 'Open Phantom again' : 'Open Phantom'}
      </a>
      {opened && (
        <p className="modal-loading" role="status">
          <span className="spinner" aria-hidden /> Waiting for Phantom… If it brought you back in a new tab, carry on there and close this one.
        </p>
      )}
      <button type="button" className="btn btn-ghost btn-block" onClick={() => adapter.cancelApproval()}>Cancel</button>
      <p className="modal-fineprint">
        No Phantom app? <a href="https://phantom.com/download" target="_blank" rel="noopener noreferrer">Get Phantom</a>
      </p>
    </Modal>
  );
}
