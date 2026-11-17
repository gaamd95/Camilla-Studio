import { useMemo } from "react";
import qrcode from "qrcode-generator";

/**
 * QR code disegnato in SVG, scuro su chiaro (le fotocamere non leggono bene quelli invertiti).
 * Serve per aprire Studio dal telefono senza digitare l'indirizzo.
 */
export function QrCode({ value, size = 160, label }: { value: string; size?: number; label?: string }) {
  const { n, path } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    let d = "";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
      }
    }
    return { n: count, path: d };
  }, [value]);
  const quiet = 4; // margine bianco richiesto dallo standard
  const box = n + quiet * 2;
  return (
    <svg
      className="qr-code"
      width={size}
      height={size}
      viewBox={`${-quiet} ${-quiet} ${box} ${box}`}
      role="img"
      aria-label={label ?? value}
      shapeRendering="crispEdges"
    >
      <rect x={-quiet} y={-quiet} width={box} height={box} fill="#fff" />
      <path d={path} fill="#0d0a14" />
    </svg>
  );
}
