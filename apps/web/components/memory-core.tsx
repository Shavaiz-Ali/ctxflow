// All plates use the same isometric projection. Drawing the edges separately
// lets the copper layer light up without repainting the whole scene.
const face =
  "M -114 -5 L -11 -60 Q 0 -66 11 -60 L 114 -5 Q 124 0 114 5 L 11 60 Q 0 66 -11 60 L -114 5 Q -124 0 -114 -5 Z";
const wall =
  "M -119 0 Q -119 3 -114 5 L -11 60 Q 0 66 11 60 L 114 5 Q 119 3 119 0 V 17 Q 119 20 114 22 L 11 77 Q 0 83 -11 77 L -114 22 Q -119 20 -119 17 Z";
const pins = Array.from({ length: 21 }, (_, index) => 18 + index * 4.45);

function Plate({ top = false }: { top?: boolean }) {
  return (
    <>
      <path d={wall} fill="url(#edge)" stroke="#111214" />
      <path d={face} fill="url(#graphite)" stroke="#76777a" strokeWidth=".9" />
      <path
        d={face}
        transform="scale(.95)"
        fill="none"
        stroke="#161719"
        strokeWidth="1.3"
      />
      <path
        d={face}
        transform="translate(0 1) scale(.94)"
        fill="none"
        stroke="#67686a"
        strokeWidth=".55"
      />
      {[-1, 1].map((side) => (
        <g key={side} transform={`scale(${side} 1)`}>
          {pins.map((x) => (
            <path
              key={x}
              d={`M${x} ${69 - x * 0.534}v8`}
              stroke={top ? "#0e0f11" : "#606063"}
              strokeWidth="2"
              strokeLinecap="round"
            />
          ))}
        </g>
      ))}
      {top && (
        <>
          <path
            d="M-94 0h10 M84 0h10 M0 -52v6 M0 46v6"
            stroke="#929295"
            strokeWidth="1.25"
          />
          <g transform="matrix(1 .535 -1 .535 0 0)" strokeWidth="6" fill="none">
            <g stroke="#190f0d" transform="translate(0 2)">
              <rect x="-28" y="-12" width="40" height="40" rx="10" />
              <rect x="-12" y="-28" width="40" height="40" rx="10" />
            </g>
            <g className="memory-emblem" stroke="#ff7159">
              <rect x="-28" y="-12" width="40" height="40" rx="10" />
              <rect x="-12" y="-28" width="40" height="40" rx="10" />
            </g>
          </g>
        </>
      )}
    </>
  );
}

export function MemoryCore() {
  return (
    <svg viewBox="-155 -132 310 278" aria-hidden="true" className="memory-core">
      <defs>
        <linearGradient id="graphite" x2="0.8" y2="1">
          <stop stopColor="#636569" />
          <stop offset=".36" stopColor="#36373c" />
          <stop offset="1" stopColor="#1c1d20" />
        </linearGradient>
        <linearGradient id="edge">
          <stop stopColor="#303035" />
          <stop offset=".04" stopColor="#151618" />
          <stop offset=".44" stopColor="#212226" />
          <stop offset=".5" stopColor="#44454a" />
          <stop offset=".56" stopColor="#27292d" />
          <stop offset=".95" stopColor="#242528" />
          <stop offset="1" stopColor="#4e5054" />
        </linearGradient>
        <linearGradient id="copper">
          <stop stopColor="#b52c14" />
          <stop offset=".25" stopColor="#ff7059" />
          <stop offset=".49" stopColor="#ffae82" />
          <stop offset=".8" stopColor="#f24c30" />
          <stop offset="1" stopColor="#b32a19" />
        </linearGradient>
      </defs>
      <g transform="translate(0 38)">
        <Plate />
      </g>
      <g className="memory-inner">
        <path
          d={wall}
          transform="translate(0 14)"
          fill="url(#copper)"
          stroke="#ff9975"
        />
        <path
          d={face}
          transform="translate(0 14)"
          fill="#e65b45"
          stroke="#ffd5bb"
          strokeWidth="2"
        />
        <path
          d={face}
          transform="translate(0 24)"
          fill="none"
          stroke="#ffd8b8"
          opacity=".6"
        />
      </g>
      <g transform="translate(0 -12)">
        <Plate />
      </g>
      <g transform="translate(0 -26) scale(.96)">
        <path d={wall} fill="#9a2819" />
        <path d={face} fill="#ff6145" stroke="#ff9570" />
      </g>
      <g className="memory-lid">
        <Plate top />
      </g>
    </svg>
  );
}

// One continuous path keeps each packet moving from sender to receiver.
// pathLength makes all seven traces share the same timing, even around bends.
export function SignalBus() {
  return (
    <svg
      className="signal-bus"
      viewBox="0 0 320 170"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {[-3, -2, -1, 0, 1, 2, 3].map((index) => {
        const y = 85 + index * 24;
        const path = `M0 ${y} H${58 - Math.abs(index) * 7} l${Math.abs(index) * 14} ${-index * 14} H${262 - Math.abs(index) * 7} l${Math.abs(index) * 14} ${index * 14} H320`;
        return (
          <g key={index}>
            <path d={path} />
            {index % 2 === 0 && (
              <path className="signal" d={path} pathLength="100" />
            )}
          </g>
        );
      })}
    </svg>
  );
}
