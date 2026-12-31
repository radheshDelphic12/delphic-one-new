import PaymentQueueTab from './PaymentQueueTab.jsx';

/** For a named payment approver who is not an admin: what is waiting, with approve and reject. */
export default function PaymentApprovalsPage() {
  return <PaymentQueueTab approverOnly />;
}
