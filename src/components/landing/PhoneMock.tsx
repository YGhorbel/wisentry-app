import Image from "next/image";

const BLUE = "#0088FF";
const GRAY = "#E9E9EB";
const PILL = {
  background: "#F3F3F3",
  boxShadow: "inset 0 0 0 0.1422cqw rgba(0,0,0,0.03), inset 0 0 0 0.4265cqw rgba(255,255,255,0.95), 0 0.4739cqw 2.3697cqw rgba(0,0,0,0.07)",
} as const;
const TAIL = "M0 -20 A20 20 0 0 1 -8 -4 C-9.4 -2.4 -10.4 -1.2 -10.5 0.4 L-10.5 2.2 C-10.4 4.3 -9.5 5.5 -8.4 6.5 C-7.6 7.3 -8.3 8.5 -9.8 7.95 C-12.7 5.9 -15.6 3.3 -18.2 1.7 C-20.4 0.4 -22.8 0 -26 0 L-26 -20 Z";

function Bubble({ me, top, reaction, children }: { me?: boolean; top: string; reaction?: string; children: string }) {
  const side = me ? { right: 0 } : { left: 0, transform: "scaleX(-1)" };
  return (
    <div style={{ display: "flex", justifyContent: me ? "flex-end" : "flex-start", alignItems: "flex-end", gap: "1.8cqw", marginTop: top }}>
      {!me && (
        <span style={{ flex: "none", display: "grid", placeItems: "center", width: "8.5cqw", height: "8.5cqw", borderRadius: "50%", background: "#EEF5FF", marginBottom: "-1cqw" }}>
          <Image src="/brand/wisentry-symbol-azure.svg" alt="" width={32} height={32} unoptimized style={{ width: "62%", height: "62%", objectFit: "contain" }} />
        </span>
      )}
      <div style={{ position: "relative", maxWidth: me ? "66.8246cqw" : "56cqw", marginLeft: me ? 0 : "3cqw" }}>
        <svg viewBox="-26 -20 26 29" aria-hidden="true" style={{ position: "absolute", width: "6.1611cqw", height: "6.872cqw", bottom: "-2.1327cqw", ...side }}>
          <path d={TAIL} fill={me ? BLUE : GRAY} />
        </svg>
        <div style={{ position: "relative", background: me ? BLUE : GRAY, color: me ? "#fff" : "#000", borderRadius: "4.7393cqw", padding: "2.3341cqw 3.1991cqw", fontSize: "4.0284cqw", lineHeight: "4.8104cqw", letterSpacing: "-0.0948cqw" }}>
          {children}
        </div>
        {reaction && (
          <span style={{ position: "absolute", zIndex: 10, left: "-3.436cqw", top: "-6.5166cqw", width: "8.0569cqw", height: "8.0569cqw" }}>
            <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", borderRadius: "50%", background: GRAY, boxShadow: "0 0 0 0.3555cqw #fff", fontSize: "3.7915cqw", lineHeight: 1 }}>{reaction}</span>
            <span style={{ position: "absolute", borderRadius: "50%", background: GRAY, width: "2.6066cqw", height: "2.6066cqw", left: "-0.1777cqw", top: "6.6943cqw" }} />
            <span style={{ position: "absolute", borderRadius: "50%", background: GRAY, width: "1.0664cqw", height: "1.0664cqw", left: "-0.7701cqw", top: "9.1825cqw" }} />
          </span>
        )}
      </div>
    </div>
  );
}

const round = { position: "absolute", display: "grid", placeItems: "center", borderRadius: "50%", ...PILL } as const;

/** Decorative iMessage-style phone with a SAMPLE conversation (illustrative, not real data). */
export function PhoneMock({ className }: { className?: string }) {
  return (
    <div className={className}>
      <div style={{ containerType: "inline-size", fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", system-ui, sans-serif', width: "100%" }}>
        <div style={{ position: "relative", background: "#000", aspectRatio: "422 / 894", borderRadius: "17.0616cqw", padding: "2.3697cqw", boxShadow: "0 50px 120px -30px rgba(0,0,0,.55)" }}>
          <div style={{ position: "relative", height: "100%", width: "100%", overflow: "hidden", background: "#fff", color: "#000", borderRadius: "14.6919cqw" }}>
            <div style={{ position: "absolute", inset: 0, padding: "37.9147cqw 3.7915cqw 18.9573cqw" }}>
              <p style={{ textAlign: "center", fontWeight: 500, fontSize: "2.8436cqw", lineHeight: "3.3886cqw", color: "#8A8A8E", margin: 0 }}>Sample · 9:41 AM</p>
              <Bubble top="2.1327cqw" me>Anyone asking for a tool like mine?</Bubble>
              <Bubble top="2.6066cqw">Yes. I found people asking for one in a few places. Want the threads?</Bubble>
              <Bubble top="8.2938cqw" me reaction="👀">Show me</Bubble>
              <p style={{ textAlign: "right", fontSize: "2.8436cqw", lineHeight: "3.3886cqw", color: "#8A8A8E", margin: "1.1848cqw 0 0", paddingRight: "4.7393cqw" }}><span style={{ fontWeight: 600 }}>Read</span> 9:41 AM</p>
            </div>
            <div style={{ position: "absolute", inset: "0 0 auto 0", height: "37.9147cqw", background: "linear-gradient(to bottom,#fff 0%,rgba(255,255,255,.94) 62%,rgba(255,255,255,0) 100%)" }} />
            <div style={{ position: "absolute", insetInline: 0, top: "3.3175cqw", height: "8.6493cqw", fontWeight: 600, color: "#000" }}>
              <span style={{ position: "absolute", insetBlock: 0, left: "4.7393cqw", width: "25.1185cqw", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "4.0284cqw" }}>9:41</span>
              <span style={{ position: "absolute", insetBlock: 0, left: "32.8199cqw", width: "29.6209cqw", borderRadius: 999, background: "#000" }} />
              <div style={{ position: "absolute", insetBlock: 0, left: "62.4408cqw", width: "30.3318cqw", display: "flex", alignItems: "center", justifyContent: "center", gap: "1.7773cqw" }}>
                <svg viewBox="0 0 18.5 12" style={{ width: "4.3839cqw", height: "2.8436cqw" }}><rect x="0" y="7.7" width="3.2" height="4.3" rx="1" fill="currentColor" /><rect x="5.1" y="5.4" width="3.2" height="6.6" rx="1" fill="currentColor" /><rect x="10.2" y="2.8" width="3.2" height="9.2" rx="1" fill="currentColor" /><rect x="15.3" y="0" width="3.2" height="12" rx="1" fill="currentColor" /></svg>
                <svg viewBox="0 0 16 12" style={{ width: "3.7915cqw", height: "2.8436cqw" }}><g fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round"><path d="M1.5 4.3 A9.4 9.4 0 0 1 14.5 4.3" /><path d="M4.3 7.3 A5.4 5.4 0 0 1 11.7 7.3" /></g><path d="M8 11.5 L5.6 9.3 A3.3 3.3 0 0 1 10.4 9.3 Z" fill="currentColor" stroke="currentColor" strokeWidth="0.9" strokeLinejoin="round" /></svg>
                <svg viewBox="0 0 27.6 13" style={{ width: "6.5403cqw", height: "3.0806cqw" }}><rect x="0.5" y="0.5" width="24.3" height="12" rx="3.9" fill="none" stroke="currentColor" strokeOpacity="0.35" /><rect x="2.2" y="2.2" width="20.9" height="8.6" rx="2.4" fill="currentColor" /><path d="M25.8 4.4 C27 4.7 27.6 5.4 27.6 6.5 C27.6 7.6 27 8.3 25.8 8.6 Z" fill="currentColor" fillOpacity="0.4" /></svg>
              </div>
            </div>
            <button type="button" aria-label="Back" style={{ ...round, border: 0, padding: 0, cursor: "pointer", left: "3.7915cqw", top: "14.455cqw", width: "10.4265cqw", height: "10.4265cqw" }}>
              <svg viewBox="0 0 12 20" style={{ width: "2.8436cqw", height: "4.7393cqw" }}><path d="M10 1.2 L1.6 10 L10 18.8" fill="none" stroke={BLUE} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <button type="button" aria-label="Video call" style={{ ...round, border: 0, padding: 0, cursor: "pointer", right: "3.7915cqw", top: "14.455cqw", width: "10.4265cqw", height: "10.4265cqw" }}>
              <svg viewBox="0 0 28 18" style={{ width: "6.6351cqw", height: "4.2654cqw" }}><rect x="1" y="1" width="18.4" height="16" rx="4.2" fill="none" stroke={BLUE} strokeWidth="1.9" /><path d="M19.4 6.6 L25.2 2.9 C26 2.4 27 3 27 3.9 V14.1 C27 15 26 15.6 25.2 15.1 L19.4 11.4" fill="none" stroke={BLUE} strokeWidth="1.9" strokeLinejoin="round" /></svg>
            </button>
            <div style={{ position: "absolute", left: "40.5213cqw", top: "14.455cqw", width: "14.218cqw", height: "14.218cqw", borderRadius: "50%", background: "#EEF5FF", display: "grid", placeItems: "center", overflow: "hidden" }}>
              <Image src="/brand/wisentry-symbol-azure.svg" alt="" width={64} height={64} unoptimized style={{ width: "62%", height: "62%", objectFit: "contain" }} />
            </div>
            <div style={{ ...PILL, position: "absolute", left: "50%", transform: "translateX(-50%)", top: "27.6066cqw", height: "7.7014cqw", padding: "0 2.8436cqw 0 3.3175cqw", display: "flex", alignItems: "center", gap: "1.8957cqw", borderRadius: 999 }}>
              <span style={{ fontWeight: 600, fontSize: "4.0284cqw", lineHeight: 1, letterSpacing: "-0.0948cqw", color: "#000" }}>Wisentry</span>
              <svg viewBox="0 0 6 12" style={{ width: "1.1848cqw", height: "2.4882cqw" }}><path d="M1.2 1.2 L4.8 6 L1.2 10.8" fill="none" stroke="#ACACAC" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </div>
            <div style={{ position: "absolute", inset: "auto 0 0 0", height: "18.9573cqw", background: "linear-gradient(to top,#fff 0%,rgba(255,255,255,.94) 55%,rgba(255,255,255,0) 100%)" }} />
            <div style={{ position: "absolute", left: "6.6351cqw", right: "6.6351cqw", bottom: "5cqw", height: "9.4787cqw", display: "flex", alignItems: "center", gap: "2.8436cqw" }}>
              <span style={{ display: "grid", placeItems: "center", borderRadius: "50%", ...PILL, background: "#F2F2F2", width: "9.4787cqw", height: "9.4787cqw", color: "#000" }}>
                <svg viewBox="0 0 16 16" style={{ width: "3.7915cqw", height: "3.7915cqw" }}><path d="M8 1 V15 M1 8 H15" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" /></svg>
              </span>
              <span style={{ ...PILL, background: "#F2F2F2", flex: 1, height: "100%", borderRadius: 999, display: "flex", alignItems: "center", paddingLeft: "4.0284cqw", fontSize: "4.0284cqw", color: "#707073", justifyContent: "space-between", paddingRight: "2.6cqw" }}>
                iMessage
                <svg viewBox="0 0 12 18" style={{ width: "2.8436cqw", height: "4.2654cqw" }}><rect x="3.4" y="0.9" width="5.2" height="10" rx="2.6" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M0.9 8.2 C0.9 11.4 3.2 13.6 6 13.6 C8.8 13.6 11.1 11.4 11.1 8.2 M6 13.6 V17.1 M3.3 17.1 H8.7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
              </span>
            </div>
            <span style={{ position: "absolute", left: "50%", transform: "translateX(-50%)", bottom: "1.4cqw", width: "32cqw", height: "1.2cqw", borderRadius: 999, background: "#000" }} />
          </div>
        </div>
      </div>
    </div>
  );
}
