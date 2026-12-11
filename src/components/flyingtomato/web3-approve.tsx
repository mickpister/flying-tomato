import { Button, Card } from "./ui";

export function Web3Approve({
  request,
  onYes,
  onNo,
}: {
  request: { method: string; detail: string } | null;
  onYes: () => void;
  onNo: () => void;
}) {
  if (!request) return null;
  return (
    <Card>
      <p className="text-base text-fg">{asked(request.method)}</p>
      {request.detail.trim() ? (
        <p className="mt-3 max-h-28 overflow-auto break-words rounded-xl bg-bg p-3 font-mono text-xs leading-relaxed text-fg">{request.detail}</p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={onYes}>Approve</Button>
        <Button variant="quiet" onClick={onNo}>
          Reject
        </Button>
      </div>
    </Card>
  );
}

function asked(method: string): string {
  const name = method.trim().toLowerCase();
  if (name.includes("typed")) return "This site wants you to sign typed data.";
  if (name === "personal_sign" || name === "eth_sign" || name === "sign" || (name.includes("sign") && !name.includes("transaction"))) {
    return "This site wants you to sign a message.";
  }
  if (
    name === "connect" ||
    name === "eth_requestaccounts" ||
    name === "wallet_requestpermissions" ||
    name.includes("requestaccounts") ||
    name.includes("permission")
  ) {
    return "This site wants to connect to this phone.";
  }
  if (
    name === "pay" ||
    name === "eth_sendtransaction" ||
    name === "eth_signtransaction" ||
    name === "wallet_sendcalls" ||
    name.includes("transaction") ||
    name.includes("sendcalls")
  ) {
    return "This site wants you to pay.";
  }
  return "This site is asking this phone to do something. Nothing happens until you tap Approve.";
}
