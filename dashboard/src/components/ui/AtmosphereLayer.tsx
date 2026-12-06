import earthHorizonUrl from '../../assets/earth-horizon.jpg';

export function TickguardShieldLogo({ size = 40 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 44 44"
      fill="none"
      aria-hidden="true"
      className="shrink-0 drop-shadow-[0_0_18px_rgba(0,217,255,0.65)]"
    >
      <defs>
        <linearGradient id="tgShieldStroke" x1="6" y1="4" x2="38" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00F5A0" />
          <stop offset="45%" stopColor="#00D9FF" />
          <stop offset="100%" stopColor="#008CFF" />
        </linearGradient>
        <linearGradient id="tgShieldFill" x1="22" y1="4" x2="22" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="rgba(0, 217, 255, 0.30)" />
          <stop offset="100%" stopColor="rgba(0, 140, 255, 0.06)" />
        </linearGradient>
      </defs>
      <path
        d="M22 3.5L36.5 9.2V20.6C36.5 29.8 30.2 37.3 22 40.5C13.8 37.3 7.5 29.8 7.5 20.6V9.2L22 3.5Z"
        fill="url(#tgShieldFill)"
        stroke="url(#tgShieldStroke)"
        strokeWidth="2.3"
        strokeLinejoin="round"
      />
      <path
        d="M22 7.4L32.8 11.7V20.4C32.8 27.5 28.1 33.4 22 36C15.9 33.4 11.2 27.5 11.2 20.4V11.7L22 7.4Z"
        stroke="rgba(0, 217, 255, 0.34)"
        strokeWidth="1"
      />
      <path
        d="M15.2 22.4L20.1 27.1L29.6 16.8"
        stroke="#00F5A0"
        strokeWidth="2.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function EarthHorizonBackdrop() {
  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
      {/* Single clean upper-right Earth horizon backdrop matching Image 2 (never repeats behind lower cards) */}
      <img
        src={earthHorizonUrl}
        alt=""
        className="animate-horizon absolute -right-8 -top-6 h-[250px] w-[620px] max-w-none select-none object-cover opacity-75 mix-blend-screen"
        style={{
          WebkitMaskImage:
            'radial-gradient(ellipse 72% 76% at 78% 24%, rgba(0,0,0,1) 18%, rgba(0,0,0,0.4) 55%, transparent 88%)',
          maskImage:
            'radial-gradient(ellipse 72% 76% at 78% 24%, rgba(0,0,0,1) 18%, rgba(0,0,0,0.4) 55%, transparent 88%)',
        }}
      />

      {/* Deep starfield specks */}
      <div
        className="absolute inset-0 opacity-45"
        style={{
          backgroundImage:
            'radial-gradient(circle at 14% 24%, rgba(244,248,255,0.48) 1px, transparent 1.4px), radial-gradient(circle at 46% 14%, rgba(0,217,255,0.42) 1px, transparent 1.4px), radial-gradient(circle at 82% 28%, rgba(244,248,255,0.42) 1px, transparent 1.4px), radial-gradient(circle at 26% 74%, rgba(0,217,255,0.36) 1px, transparent 1.4px), radial-gradient(circle at 74% 82%, rgba(0,245,160,0.32) 1px, transparent 1.4px)',
          backgroundSize: '360px 360px',
        }}
      />
    </div>
  );
}

export function TelemetrySphereGraphic() {
  return (
    <svg viewBox="0 0 180 100" className="h-16 w-full opacity-95" aria-hidden="true">
      <defs>
        <radialGradient id="tgMeshGlow" cx="50%" cy="50%" r="48%">
          <stop offset="0%" stopColor="rgba(0, 217, 255, 0.44)" />
          <stop offset="65%" stopColor="rgba(0, 140, 255, 0.14)" />
          <stop offset="100%" stopColor="rgba(3, 8, 20, 0)" />
        </radialGradient>
      </defs>
      <circle cx="90" cy="48" r="40" fill="url(#tgMeshGlow)" />
      <circle cx="90" cy="48" r="32" fill="none" stroke="rgba(0, 217, 255, 0.45)" strokeWidth="1.2" />
      <ellipse cx="90" cy="48" rx="32" ry="12" fill="none" stroke="rgba(0, 217, 255, 0.3)" strokeWidth="1" />
      <ellipse cx="90" cy="48" rx="14" ry="32" fill="none" stroke="rgba(0, 140, 255, 0.34)" strokeWidth="1" />
      <ellipse cx="90" cy="48" rx="26" ry="26" fill="none" stroke="rgba(0, 217, 255, 0.18)" strokeWidth="0.9" strokeDasharray="2 3" />
      <ellipse
        cx="90"
        cy="48"
        rx="44"
        ry="15"
        transform="rotate(-16 90 48)"
        fill="none"
        stroke="rgba(0, 245, 160, 0.44)"
        strokeWidth="1.1"
        strokeDasharray="3 5"
      />
      <circle cx="65" cy="39" r="2.4" fill="#00F5A0" />
      <circle cx="117" cy="54" r="2.4" fill="#00D9FF" />
      <circle cx="88" cy="22" r="2.1" fill="#A78BFA" />
      <path d="M8 85 Q 90 66 172 85" fill="none" stroke="rgba(0, 217, 255, 0.48)" strokeWidth="1.4" />
      <path d="M18 92 Q 90 76 162 92" fill="none" stroke="rgba(0, 140, 255, 0.25)" strokeWidth="1" />
    </svg>
  );
}
