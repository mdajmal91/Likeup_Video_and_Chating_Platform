import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { QRCodeCanvas } from "qrcode.react";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeIndianRupee,
  Bell,
  ChevronRight,
  Clock3,
  CreditCard,
  Gift,
  LockKeyhole,
  Phone,
  QrCode,
  ScanLine,
  ShieldCheck,
  Smartphone,
  WalletCards,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import "./Payments.css";

const actionCopy = {
  send: { title: "Send money", description: "Sending money is unavailable until LikeUp connects a secure, regulated payment provider." },
  request: { title: "Request money", description: "Payment requests will be available after the secure payment service launches." },
  scan: { title: "Scan a payment QR", description: "QR scanning is disabled until LikeUp can safely process and verify payments." },
  recharge: { title: "Mobile recharge", description: "Recharges are not available yet. No payment has been started." },
  bank: { title: "Payment methods", description: "Bank accounts and UPI IDs cannot be linked until secure payment processing is ready." },
  alerts: { title: "Payment alerts", description: "Payment notifications will appear here after the payment service launches." },
  transaction: { title: "Transaction history", description: "There are no LikeUp transactions to show. This page does not create sample transactions." },
};

function ComingSoonDialog({ action, onClose }) {
  const dialogRef = useRef(null);
  const actionInfo = action && actionCopy[action];

  useEffect(() => {
    if (!actionInfo) return undefined;
    const previousFocus = document.activeElement;
    dialogRef.current?.focus();
    function handleKeyDown(event) {
      if (event.key === "Escape") onClose();
      if (event.key === "Tab") {
        const focusable = dialogRef.current?.querySelectorAll("button:not([disabled]), a[href]");
        if (!focusable?.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [actionInfo, onClose]);

  if (!actionInfo) return null;
  return (
    <div className="lp-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="lp-modal lp-coming-soon-dialog" role="dialog" aria-modal="true" aria-labelledby="lp-dialog-title" aria-describedby="lp-dialog-description" tabIndex={-1} ref={dialogRef}>
        <header className="lp-modal-heading">
          <h2 id="lp-dialog-title">{actionInfo.title}</h2>
          <button type="button" onClick={onClose} aria-label="Close dialog"><X size={19}/></button>
        </header>
        <div className="lp-coming-soon-mark"><Clock3 size={24}/></div>
        <span className="lp-coming-soon-label"><i/>Coming Soon</span>
        <p id="lp-dialog-description">{actionInfo.description}</p>
        <div className="lp-coming-soon-security"><ShieldCheck size={17}/> Your balance and transactions will never be simulated.</div>
        <button type="button" className="lp-primary-button lp-full" onClick={onClose}>Got it</button>
      </section>
    </div>
  );
}

export default function Payments() {
  const { user } = useAuth();
  const [dialogAction, setDialogAction] = useState("");
  const openDialog = (action) => setDialogAction(action);
  const closeDialog = useCallback(() => setDialogAction(""), []);
  const profileQrValue = `LIKEUP-PAYMENTS-NOT-A-REAL-UPI-QR:${user?.username || "guest"}`;

  return (
    <div className="lp-app lp-page">
      <header className="lp-header">
        <Link to="/" className="lp-brand" aria-label="LikeUp home">
          <span className="lp-brand-mark">L</span>
          <span><strong>LikeUp</strong><small>Payments</small></span>
        </Link>
        <div className="lp-header-actions">
          <span className="lp-live-status"><i/>Coming Soon</span>
          <Link to="/profile" className="lp-icon-button" aria-label="Your profile"><WalletCards size={19}/></Link>
        </div>
      </header>

      <div className="lp-layout lp-payments-layout">
        <aside className="lp-sidebar" aria-label="Payments sections">
          <div className="lp-sidebar-user">
            <span className="lp-profile-avatar">{user?.name?.charAt(0)?.toUpperCase() || "L"}</span>
            <strong>{user?.name || "LikeUp member"}</strong>
            <small>@{user?.username || "guest"}</small>
          </div>
          <button className="active" type="button" onClick={() => document.getElementById("wallet-overview")?.scrollIntoView({ behavior: "smooth" })}><WalletCards/> Wallet overview</button>
          <button type="button" onClick={() => document.getElementById("payment-methods")?.scrollIntoView({ behavior: "smooth" })}><CreditCard/> Payment methods</button>
          <button type="button" onClick={() => document.getElementById("payment-history")?.scrollIntoView({ behavior: "smooth" })}><Clock3/> Transactions</button>
          <div className="lp-sidebar-note"><ShieldCheck size={17}/> Secure payments are being prepared. No financial action is active yet.</div>
        </aside>

        <div className="lp-page-area">
          <main className="lp-main lp-content-page">
            <section className="lp-hero lp-payments-hero">
              <div><span>YOUR SOCIAL WALLET</span><h1>Money, made more social.</h1><p>Payments are being prepared for LikeUp.</p></div>
              <WalletCards aria-hidden="true"/>
              <span className="lp-live-status lp-hero-status"><i/>Coming Soon</span>
            </section>

            <section id="wallet-overview" className="lp-wallet-overview lp-wallet-overview-compact" aria-labelledby="wallet-balance-title">
              <div>
                <span id="wallet-balance-title">AVAILABLE BALANCE</span>
                <strong className="lp-balance-placeholder">Not connected</strong>
                <small>No funds are held or represented by this preview.</small>
              </div>
              <span className="lp-wallet-visibility" aria-label="Balance unavailable"><LockKeyhole size={17}/></span>
              <div className="lp-wallet-actions lp-wallet-actions-page">
                <button type="button" onClick={() => openDialog("send")}><ArrowUpRight size={16}/>Send money</button>
                <button type="button" onClick={() => openDialog("request")}><ArrowDownLeft size={16}/>Request</button>
                <button type="button" onClick={() => openDialog("scan")}><ScanLine size={16}/>Scan QR</button>
              </div>
            </section>

            <section className="lp-section" aria-labelledby="quick-actions-title">
              <div className="lp-section-heading"><h2 id="quick-actions-title">Quick actions</h2><span>Preview only</span></div>
              <div className="lp-transfer-grid">
                <button type="button" onClick={() => openDialog("send")}><span className="lp-transfer-icon purple"><ArrowUpRight/></span><strong>Send to a friend</strong></button>
                <button type="button" onClick={() => openDialog("request")}><span className="lp-transfer-icon blue"><ArrowDownLeft/></span><strong>Request money</strong></button>
                <button type="button" onClick={() => openDialog("scan")}><span className="lp-transfer-icon pink"><QrCode/></span><strong>Scan a QR code</strong></button>
                <button type="button" onClick={() => openDialog("recharge")}><span className="lp-transfer-icon orange"><Smartphone/></span><strong>Mobile recharge</strong></button>
              </div>
            </section>

            <section className="lp-section" aria-labelledby="receive-title">
              <div className="lp-section-heading"><h2 id="receive-title">Receive with QR</h2><span>Non-payment preview</span></div>
              <div className="lp-receive-card">
                <div className="lp-receive-qr" aria-label="A non-payment LikeUp preview QR code">
                  <QRCodeCanvas value={profileQrValue} size={176} level="M" includeMargin />
                  <small>LikeUp preview code</small>
                </div>
                <div className="lp-receive-details">
                  <span className="lp-mini-icon"><QrCode size={19}/></span>
                  <h2>Payment QR is not active</h2>
                  <p>This preview code is not a UPI QR and cannot transfer money.</p>
                  <div className="lp-upi-copy"><div><small>UPI ID</small><strong>Available when payments launch</strong></div><LockKeyhole size={17}/></div>
                  <button type="button" className="lp-primary-button" onClick={() => openDialog("request")}>Set up receiving <ArrowRight size={16}/></button>
                  <small>LikeUp will only enable payment QR codes after secure payment processing is ready.</small>
                </div>
              </div>
            </section>

            <section id="payment-methods" className="lp-section" aria-labelledby="payment-methods-title">
              <div className="lp-section-heading"><h2 id="payment-methods-title">Payment methods</h2><span>Not connected</span></div>
              <div className="lp-settings-list">
                <button type="button" onClick={() => openDialog("bank")}><CreditCard/><span><strong>Bank account</strong><small>Add a method after secure payments launch</small></span><ChevronRight/></button>
                <button type="button" onClick={() => openDialog("bank")}><BadgeIndianRupee/><span><strong>UPI ID</strong><small>No UPI details have been saved</small></span><ChevronRight/></button>
                <p className="lp-security-info"><ShieldCheck size={16}/> Your bank or UPI credentials are not collected on this page.</p>
              </div>
            </section>

            <section className="lp-section" aria-labelledby="recharges-title">
              <div className="lp-section-heading"><h2 id="recharges-title">Recharge &amp; services</h2><span>Coming Soon</span></div>
              <div className="lp-recharge-grid">
                {[{ label: "Mobile recharge", icon: Phone }, { label: "Gift cards", icon: Gift }, { label: "Bill payments", icon: CreditCard }, { label: "Payment alerts", icon: Bell }].map(({ label, icon: Icon }, index) => (
                  <button type="button" key={label} onClick={() => openDialog(index === 3 ? "alerts" : "recharge")}><span><Icon size={20}/></span><strong>{label}</strong></button>
                ))}
              </div>
            </section>

            <section id="payment-history" className="lp-section" aria-labelledby="history-title">
              <div className="lp-section-heading"><h2 id="history-title">Recent transactions</h2><button type="button" className="lp-link-button" onClick={() => openDialog("transaction")}>View history <ChevronRight size={15}/></button></div>
              <div className="lp-transaction-list lp-transactions-empty">
                <div className="lp-empty"><Clock3 size={25}/><strong>No transactions</strong><span>LikeUp has not processed any payments.</span></div>
              </div>
            </section>
          </main>
        </div>
      </div>
      <ComingSoonDialog action={dialogAction} onClose={closeDialog}/>
    </div>
  );
}
