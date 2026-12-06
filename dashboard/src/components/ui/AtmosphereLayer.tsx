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
    <svg
      viewBox="0 0 200 175"
      className="pointer-events-none h-[156px] w-full select-none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="qnxGlobeHalo" cx="50%" cy="42%" r="48%">
          <stop offset="0%" stopColor="rgba(0, 175, 255, 0.34)" />
          <stop offset="55%" stopColor="rgba(0, 110, 235, 0.16)" />
          <stop offset="100%" stopColor="rgba(2, 8, 22, 0)" />
        </radialGradient>
        <radialGradient id="qnxSphereBody" cx="38%" cy="30%" r="65%">
          <stop offset="0%" stopColor="#0D2B52" stopOpacity="0.9" />
          <stop offset="52%" stopColor="#041024" stopOpacity="0.96" />
          <stop offset="100%" stopColor="#020712" stopOpacity="1" />
        </radialGradient>
        <linearGradient id="qnxWaveGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#008CFF" stopOpacity="0.22" />
          <stop offset="35%" stopColor="#00D9FF" stopOpacity="0.88" />
          <stop offset="70%" stopColor="#42E8FF" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#008CFF" stopOpacity="0.22" />
        </linearGradient>
        <pattern id="qnxContinentDots" width="3.2" height="3.2" patternUnits="userSpaceOnUse">
          <circle cx="1.4" cy="1.4" r="0.95" fill="#7BE3FF" opacity="0.92" />
        </pattern>
        <clipPath id="qnxGlobeClip">
          <circle cx="104" cy="64" r="46" />
        </clipPath>
      </defs>

      {/* Ambient cyan globe halo */}
      <circle cx="104" cy="64" r="64" fill="url(#qnxGlobeHalo)" />

      {/* Outer radiating telemetry spokes around globe rim */}
      {Array.from({ length: 28 }, (_, i) => {
        const a = (i / 28) * Math.PI * 2;
        const r0 = 49;
        const r1 = i % 2 === 0 ? 59 : 55;
        return (
          <line
            key={i}
            x1={104 + Math.cos(a) * r0}
            y1={64 + Math.sin(a) * r0}
            x2={104 + Math.cos(a) * r1}
            y2={64 + Math.sin(a) * r1}
            stroke="rgba(0, 217, 255, 0.28)"
            strokeWidth="0.9"
            strokeDasharray="1.4 2.2"
          />
        );
      })}

      {/* Ocean sphere + longitude/latitude wireframe grid */}
      <circle
        cx="104"
        cy="64"
        r="46"
        fill="url(#qnxSphereBody)"
        stroke="rgba(56, 200, 255, 0.48)"
        strokeWidth="1"
      />
      <g clipPath="url(#qnxGlobeClip)">
        <ellipse cx="104" cy="64" rx="46" ry="16" fill="none" stroke="rgba(0, 217, 255, 0.18)" strokeWidth="0.7" />
        <ellipse cx="104" cy="46" rx="41" ry="11" fill="none" stroke="rgba(0, 217, 255, 0.14)" strokeWidth="0.7" />
        <ellipse cx="104" cy="82" rx="41" ry="11" fill="none" stroke="rgba(0, 217, 255, 0.14)" strokeWidth="0.7" />
        <ellipse cx="104" cy="64" rx="22" ry="46" fill="none" stroke="rgba(0, 217, 255, 0.18)" strokeWidth="0.7" />
        <ellipse cx="104" cy="64" rx="35" ry="46" fill="none" stroke="rgba(0, 217, 255, 0.12)" strokeWidth="0.7" />

        {/* Dotted holographic North & South America landmasses */}
        <path
          d="M66 31 L84 22 L106 23 L112 31 L104 41 L98 52 L92 59 L86 58 L79 49 L69 44 Z"
          fill="rgba(56, 189, 248, 0.22)"
        />
        <path
          d="M66 31 L84 22 L106 23 L112 31 L104 41 L98 52 L92 59 L86 58 L79 49 L69 44 Z"
          fill="url(#qnxContinentDots)"
        />
        <path
          d="M96 63 L113 62 L125 71 L122 86 L112 103 L103 107 L99 91 L94 74 Z"
          fill="rgba(56, 189, 248, 0.22)"
        />
        <path
          d="M96 63 L113 62 L125 71 L122 86 L112 103 L103 107 L99 91 L94 74 Z"
          fill="url(#qnxContinentDots)"
        />
        {/* Eastern limb continent shimmer */}
        <path
          d="M134 40 L147 46 L149 62 L139 68 L131 54 Z"
          fill="url(#qnxContinentDots)"
          opacity="0.58"
        />

        {/* Crisp atmospheric horizon arc */}
        <circle
          cx="104"
          cy="64"
          r="45.2"
          fill="none"
          stroke="rgba(125, 232, 255, 0.42)"
          strokeWidth="1.2"
        />
      </g>

      {/* Bottom flowing cyan cyber-mesh ribbon */}
      <g opacity="0.92">
        <path
          d="M-8 148 C 36 128, 72 168, 118 158 C 154 150, 174 132, 210 144"
          fill="none"
          stroke="url(#qnxWaveGrad)"
          strokeWidth="1.5"
        />
        <path
          d="M-8 153 C 42 135, 76 172, 122 155 C 156 143, 178 135, 210 149"
          fill="none"
          stroke="url(#qnxWaveGrad)"
          strokeWidth="1.15"
          opacity="0.72"
        />
        <path
          d="M-8 158 C 48 143, 82 174, 127 152 C 160 137, 182 140, 210 155"
          fill="none"
          stroke="url(#qnxWaveGrad)"
          strokeWidth="0.95"
          opacity="0.52"
        />
        <path
          d="M-8 163 C 54 150, 88 175, 132 149 C 164 132, 186 146, 210 161"
          fill="none"
          stroke="url(#qnxWaveGrad)"
          strokeWidth="0.8"
          opacity="0.34"
        />
        <path
          d="M-8 168 C 60 158, 94 174, 138 146 C 168 128, 190 152, 210 166"
          fill="none"
          stroke="url(#qnxWaveGrad)"
          strokeWidth="0.7"
          opacity="0.22"
        />
      </g>
    </svg>
  );
}
